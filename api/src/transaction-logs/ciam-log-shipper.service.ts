import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { safeFetch, validateOutboundUrl } from '../common/safe-fetch.util';
import { EventSeverity } from '../common/event-taxonomy.util';

export interface CiamIngestEventPayload {
  event_id: number;
  action_type: string;
  severity: EventSeverity;
  actor_username: string;
  target_username?: string;
  status: 'SUCCESS' | 'FAILED' | 'WARNING' | 'INFO';
  reason: string;
  ip_address: string;
  external_event_id: string;
  occurred_at: string;
  details?: Record<string, any> | null;
}

interface ShipperConfig {
  enabled: boolean;
  baseUrl: string;
  m2mKey: string;
  appCode: string;
  fetchedAt: number;
}

const CONFIG_CACHE_TTL_MS = 30 * 1000;
const MAX_QUEUE_SIZE = 500;
const BATCH_SIZE = 100;
const FLUSH_THRESHOLD = 50;
const FLUSH_INTERVAL_MS = 2500;
const CIRCUIT_BREAKER_THRESHOLD = 5;
const CIRCUIT_BREAKER_COOLDOWN_MS = 60 * 1000;

@Injectable()
export class CiamLogShipperService implements OnModuleDestroy {
  private readonly logger = new Logger(CiamLogShipperService.name);
  private readonly queue: CiamIngestEventPayload[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private isFlushing = false;
  private configCache: ShipperConfig | null = null;
  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;

  constructor(private readonly prisma: PrismaService) {}

  invalidateConfigCache(): void {
    this.configCache = null;
  }

  private async getConfig(): Promise<ShipperConfig> {
    const now = Date.now();
    if (this.configCache && now - this.configCache.fetchedAt < CONFIG_CACHE_TTL_MS) {
      return this.configCache;
    }

    try {
      const rows = await this.prisma.systemSetting.findMany({
        where: {
          key: {
            in: [
              'ciam_base_url',
              'ciam_m2m_key',
              'ciam_app_code',
              'ciam_log_shipping_enabled',
            ],
          },
        },
      });
      const map = new Map<string, string>();
      for (const r of rows) {
        if (r.value !== null && r.value !== undefined) {
          map.set(r.key, String(r.value));
        }
      }

      const enabledRaw = (map.get('ciam_log_shipping_enabled') ?? 'true').toLowerCase();
      const enabled = enabledRaw === 'true' || enabledRaw === '1';
      const baseUrl = (map.get('ciam_base_url') || 'https://ciam.windowasia.com').trim().replace(/\/+$/, '');
      const m2mKey = (map.get('ciam_m2m_key') || '').trim();
      const appCode = (map.get('ciam_app_code') || 'worksync').trim().toLowerCase() || 'worksync';

      this.configCache = {
        enabled,
        baseUrl,
        m2mKey,
        appCode,
        fetchedAt: now,
      };
      return this.configCache;
    } catch (err: any) {
      this.logger.warn(`Could not read log shipper config: ${err?.message || err}`);
      return {
        enabled: false,
        baseUrl: '',
        m2mKey: '',
        appCode: 'worksync',
        fetchedAt: now,
      };
    }
  }

  /**
   * Fire-and-forget enqueue (never throws, never blocks caller).
   */
  enqueue(event: CiamIngestEventPayload): void {
    try {
      if (this.queue.length >= MAX_QUEUE_SIZE) {
        this.queue.shift();
      }
      this.queue.push(event);

      if (this.queue.length >= FLUSH_THRESHOLD) {
        void this.flush();
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          void this.flush();
        }, FLUSH_INTERVAL_MS);
        if (typeof this.flushTimer.unref === 'function') {
          this.flushTimer.unref();
        }
      }
    } catch {
      // Best-effort shipping must never interrupt business flows
    }
  }

  async flush(): Promise<void> {
    if (this.isFlushing || this.queue.length === 0) return;

    this.isFlushing = true;
    try {
      const config = await this.getConfig();
      if (!config.enabled || !config.baseUrl || !config.m2mKey) {
        this.queue.length = 0;
        return;
      }

      if (
        this.consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD &&
        Date.now() < this.circuitOpenUntil
      ) {
        this.queue.length = 0;
        return;
      }

      const ingestUrl = `${config.baseUrl}/api/v1/logs/ingest`;
      try {
        validateOutboundUrl(ingestUrl);
      } catch (urlErr: any) {
        this.logger.warn(`CIAM log ingest URL rejected by SSRF guard: ${urlErr?.message}`);
        this.queue.length = 0;
        return;
      }

      while (this.queue.length > 0) {
        const batch = this.queue.splice(0, BATCH_SIZE);
        try {
          const res = await safeFetch(
            ingestUrl,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Spoke-App-Code': config.appCode,
                'X-Management-API-Key': config.m2mKey,
              },
              body: JSON.stringify({
                app_code: config.appCode,
                events: batch,
              }),
            },
            { timeoutMs: 2500 },
          );

          if (res.ok) {
            this.consecutiveFailures = 0;
            this.circuitOpenUntil = 0;
          } else {
            this.recordFailure(`HTTP ${res.status}`);
            break;
          }
        } catch (err: any) {
          this.recordFailure(err?.message || 'network_error');
          break;
        }
      }
    } finally {
      this.isFlushing = false;
    }
  }

  private recordFailure(reason: string): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
      this.circuitOpenUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
      this.logger.warn(
        `CIAM log shipper circuit breaker opened for 60s after ${this.consecutiveFailures} failures (${reason})`,
      );
    } else {
      this.logger.warn(
        `CIAM log shipper transient failure (${this.consecutiveFailures}/${CIRCUIT_BREAKER_THRESHOLD}): ${reason}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      await this.flush();
    } catch {
      // Ignore shutdown flush errors
    }
  }
}
