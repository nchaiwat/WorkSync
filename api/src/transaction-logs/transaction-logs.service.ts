import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CIAM_FRAMEWORK_VERSION, normalizeIp } from '../common/ip.util';
import {
  EventSeverity,
  redactSecretsForLog,
  resolveEventMetadata,
  toCefSeverity,
} from '../common/event-taxonomy.util';
import { CiamLogShipperService } from './ciam-log-shipper.service';

export interface RecordLogDto {
  category: string;
  action: string;
  status?: 'success' | 'failed' | 'warning' | 'info';
  eventId?: number;
  severity?: EventSeverity;
  ipAddress?: string;
  message: string;
  details?: any;
  recordsCount?: number;
  durationMs?: number;
  triggeredBy: string;
  targetUsername?: string;
  skipShip?: boolean;
}

export interface AuditLogQueryFilters {
  category?: string;
  eventId?: number;
  severity?: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export type AuditLogExportFormat = 'csv' | 'json' | 'cef';

function csvCell(value: any): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function cefHeaderEscape(value: string): string {
  return String(value || '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

function cefExtEscape(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/=/g, '\\=')
    .replace(/[\r\n]+/g, ' ');
}

function mapStatusToIngest(status: string): 'SUCCESS' | 'FAILED' | 'WARNING' | 'INFO' {
  switch (String(status || '').toLowerCase()) {
    case 'success':
      return 'SUCCESS';
    case 'failed':
      return 'FAILED';
    case 'warning':
      return 'WARNING';
    case 'info':
    default:
      return 'INFO';
  }
}

function parseActorUsername(triggeredBy: string): string {
  const raw = String(triggeredBy || 'system').trim();
  const stripped = raw.replace(/^(user|system|ip):/i, '').trim();
  return stripped || 'system';
}

@Injectable()
export class TransactionLogsService {
  private readonly logger = new Logger(TransactionLogsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ciamLogShipper: CiamLogShipperService,
  ) {}

  async recordLog(data: RecordLogDto) {
    try {
      const normalizedStatus = data.status || 'success';
      const meta = resolveEventMetadata(
        data.category,
        data.action,
        normalizedStatus,
        data.eventId,
        data.severity,
      );

      let redactedObj: any = null;
      let detailsStr: string | null = null;
      if (data.details !== undefined && data.details !== null) {
        if (typeof data.details === 'object') {
          redactedObj = redactSecretsForLog(data.details);
          detailsStr = JSON.stringify(redactedObj);
        } else {
          const redactedStr = redactSecretsForLog(String(data.details));
          detailsStr = String(redactedStr);
          redactedObj = { raw: detailsStr };
        }
      }

      const rawIp =
        data.ipAddress ||
        (typeof data.details === 'object' && data.details?.ip
          ? String(data.details.ip)
          : undefined);
      const ipAddress = normalizeIp(rawIp);

      const created = await this.prisma.transactionLog.create({
        data: {
          category: data.category,
          action: data.action,
          eventId: meta.eventId,
          severity: meta.severity,
          status: normalizedStatus,
          ipAddress,
          message: String(redactSecretsForLog(data.message || '')).slice(0, 500),
          details: detailsStr,
          recordsCount: data.recordsCount ?? 0,
          durationMs: data.durationMs ?? 0,
          triggeredBy: data.triggeredBy,
        },
      });

      if (created && !data.skipShip) {
        const actorUsername = parseActorUsername(data.triggeredBy);
        const targetUsername =
          data.targetUsername ||
          redactedObj?.target_username ||
          redactedObj?.username ||
          redactedObj?.user ||
          actorUsername;

        this.ciamLogShipper.enqueue({
          event_id: meta.eventId,
          action_type: meta.actionType,
          severity: meta.severity,
          actor_username: actorUsername,
          target_username: targetUsername ? String(targetUsername) : undefined,
          status: mapStatusToIngest(normalizedStatus),
          reason: created.message,
          ip_address: ipAddress,
          external_event_id: `worksync-tx-${created.id}`,
          occurred_at: created.createdAt.toISOString(),
          details: {
            category: data.category,
            action: data.action,
            ...(redactedObj && typeof redactedObj === 'object' ? redactedObj : {}),
          },
        });
      }

      return created;
    } catch (err: any) {
      this.logger.error(`Failed to record transaction log: ${err.message}`, err.stack);
      return null;
    }
  }

  private buildWhereClause(filters: AuditLogQueryFilters): any {
    const where: any = {};

    if (filters.category && filters.category.trim() !== '') {
      where.category = filters.category.trim();
    }
    if (filters.eventId !== undefined && !Number.isNaN(filters.eventId)) {
      where.eventId = filters.eventId;
    }
    if (filters.severity && filters.severity.trim() !== '') {
      where.severity = filters.severity.trim().toUpperCase();
    }
    if (filters.status && filters.status.trim() !== '') {
      where.status = filters.status.trim().toLowerCase();
    }
    if (filters.search && filters.search.trim() !== '') {
      const q = filters.search.trim();
      where.OR = [
        { message: { contains: q, mode: 'insensitive' } },
        { action: { contains: q, mode: 'insensitive' } },
        { triggeredBy: { contains: q, mode: 'insensitive' } },
        { ipAddress: { contains: q, mode: 'insensitive' } },
        { details: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (filters.dateFrom || filters.dateTo) {
      where.createdAt = {};
      if (filters.dateFrom) {
        const from = new Date(filters.dateFrom);
        if (!Number.isNaN(from.getTime())) {
          where.createdAt.gte = from;
        }
      }
      if (filters.dateTo) {
        const to = new Date(filters.dateTo);
        if (!Number.isNaN(to.getTime())) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(filters.dateTo.trim())) {
            to.setUTCHours(23, 59, 59, 999);
          }
          where.createdAt.lte = to;
        }
      }
      if (Object.keys(where.createdAt).length === 0) {
        delete where.createdAt;
      }
    }

    return where;
  }

  async queryLogs(filters: AuditLogQueryFilters = {}) {
    try {
      const where = this.buildWhereClause(filters);
      const limit = Math.min(100, Math.max(1, Number(filters.limit) || 50));
      const offset = Math.max(0, Number(filters.offset) || 0);

      const [logs, total] = await Promise.all([
        this.prisma.transactionLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
        }),
        this.prisma.transactionLog.count({ where }),
      ]);

      return { logs, total, limit, offset };
    } catch (err: any) {
      this.logger.warn(`Could not query transaction logs: ${err.message}`);
      return { logs: [], total: 0, limit: 50, offset: 0 };
    }
  }

  async getRecentLogs(category?: string, limit = 50) {
    const { logs } = await this.queryLogs({ category, limit, offset: 0 });
    return logs;
  }

  async exportLogs(
    filters: AuditLogQueryFilters,
    format: AuditLogExportFormat,
  ): Promise<{ contentType: string; filename: string; content: string; count: number }> {
    const where = this.buildWhereClause(filters);
    const logs = await this.prisma.transactionLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    const appCodeRow = await this.prisma.systemSetting
      .findUnique({ where: { key: 'ciam_app_code' } })
      .catch(() => null);
    const appCode = (appCodeRow?.value || 'worksync').trim() || 'worksync';
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');

    if (format === 'json') {
      const ecsEvents = logs.map((log) => {
        const meta = resolveEventMetadata(
          log.category,
          log.action,
          log.status,
          log.eventId ?? undefined,
          (log.severity as EventSeverity) || undefined,
        );
        let parsedDetails: any = null;
        if (log.details) {
          try {
            parsedDetails = JSON.parse(log.details);
          } catch {
            parsedDetails = { raw: log.details };
          }
        }
        return {
          '@timestamp': log.createdAt.toISOString(),
          ecs: { version: '8.11.0' },
          service: { name: appCode, version: CIAM_FRAMEWORK_VERSION },
          event: {
            id: `worksync-tx-${log.id}`,
            code: String(meta.eventId),
            category: [log.category],
            action: log.action,
            severity: toCefSeverity(meta.severity),
            original_severity: meta.severity,
            outcome: mapStatusToIngest(log.status).toLowerCase(),
          },
          source: { ip: log.ipAddress },
          user: { name: parseActorUsername(log.triggeredBy) },
          message: log.message,
          labels: {
            triggered_by: log.triggeredBy,
            records_count: log.recordsCount,
            duration_ms: log.durationMs,
            details: parsedDetails,
          },
        };
      });

      return {
        contentType: 'application/json; charset=utf-8',
        filename: `WORKSYNC_AUDIT_LOGS_${dateStamp}.json`,
        content: JSON.stringify(ecsEvents, null, 2),
        count: logs.length,
      };
    }

    if (format === 'cef') {
      const lines = logs.map((log) => {
        const meta = resolveEventMetadata(
          log.category,
          log.action,
          log.status,
          log.eventId ?? undefined,
          (log.severity as EventSeverity) || undefined,
        );
        const cefSev = toCefSeverity(meta.severity);
        const actor = cefExtEscape(parseActorUsername(log.triggeredBy));
        const msg = cefExtEscape(log.message);
        const ip = cefExtEscape(log.ipAddress);
        const outcome = cefExtEscape(mapStatusToIngest(log.status));
        const cat = cefExtEscape(log.category);
        return `CEF:0|WindowAsia|WorkSync|${CIAM_FRAMEWORK_VERSION}|${meta.eventId}|${cefHeaderEscape(log.action)}|${cefSev}|rt=${log.createdAt.toISOString()} src=${ip} suser=${actor} outcome=${outcome} cat=${cat} externalId=worksync-tx-${log.id} msg=${msg}`;
      });

      return {
        contentType: 'text/plain; charset=utf-8',
        filename: `WORKSYNC_AUDIT_LOGS_${dateStamp}.cef`,
        content: lines.join('\n'),
        count: logs.length,
      };
    }

    // Default: CSV with UTF-8 BOM
    const header = [
      'id',
      'occurred_at',
      'source_app',
      'event_id',
      'severity',
      'category',
      'action',
      'status',
      'ip_address',
      'triggered_by',
      'message',
      'details',
    ].join(',');
    const rows = logs.map((log) => {
      const meta = resolveEventMetadata(
        log.category,
        log.action,
        log.status,
        log.eventId ?? undefined,
        (log.severity as EventSeverity) || undefined,
      );
      return [
        csvCell(log.id),
        csvCell(log.createdAt.toISOString()),
        csvCell(appCode),
        csvCell(meta.eventId),
        csvCell(meta.severity),
        csvCell(log.category),
        csvCell(log.action),
        csvCell(log.status),
        csvCell(log.ipAddress),
        csvCell(log.triggeredBy),
        csvCell(log.message),
        csvCell(log.details || ''),
      ].join(',');
    });

    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `WORKSYNC_AUDIT_LOGS_${dateStamp}.csv`,
      content: '\uFEFF' + [header, ...rows].join('\n'),
      count: logs.length,
    };
  }
}
