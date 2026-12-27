import {
  Controller,
  Get,
  Query,
  Req,
  Res,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import * as express from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { extractClientIp } from '../common/ip.util';
import {
  AuditLogExportFormat,
  AuditLogQueryFilters,
  TransactionLogsService,
} from './transaction-logs.service';

const ALLOWED_ROLES = new Set<string>([Role.ADMIN, Role.AUDITOR, 'ADMIN', 'SUPER_ADMIN', 'AUDITOR']);

@Controller(['api/v1/audit-logs', 'api/audit-logs', 'audit-logs'])
@UseGuards(JwtAuthGuard)
export class TransactionLogsController {
  constructor(private readonly transactionLogsService: TransactionLogsService) {}

  private assertAdminOrAuditor(req: express.Request): any {
    const user = req.user as any;
    const roleStr = String(user?.role || '').toUpperCase();
    if (!user || !ALLOWED_ROLES.has(roleStr)) {
      throw new ForbiddenException('เฉพาะผู้ดูแลระบบหรือผู้ตรวจสอบเท่านั้นที่สามารถเข้าถึง Audit Logs ได้');
    }
    return user;
  }

  private parseFilters(query: Record<string, any>): AuditLogQueryFilters {
    const rawEventId = query.event_id ? parseInt(String(query.event_id), 10) : undefined;
    const rawLimit = query.limit ? parseInt(String(query.limit), 10) : 50;
    const rawOffset = query.offset ? parseInt(String(query.offset), 10) : 0;

    return {
      category: query.category ? String(query.category) : undefined,
      eventId: rawEventId !== undefined && !Number.isNaN(rawEventId) ? rawEventId : undefined,
      severity: query.severity ? String(query.severity) : undefined,
      status: query.status ? String(query.status) : undefined,
      search: query.search ? String(query.search) : undefined,
      dateFrom: query.date_from ? String(query.date_from) : undefined,
      dateTo: query.date_to ? String(query.date_to) : undefined,
      limit: Number.isNaN(rawLimit) ? 50 : Math.min(100, Math.max(1, rawLimit)),
      offset: Number.isNaN(rawOffset) ? 0 : Math.max(0, rawOffset),
    };
  }

  @Get()
  async listAuditLogs(@Query() query: Record<string, any>, @Req() req: express.Request) {
    this.assertAdminOrAuditor(req);
    const filters = this.parseFilters(query);
    const { logs, total, limit, offset } = await this.transactionLogsService.queryLogs(filters);

    return {
      status: 'success',
      data: logs,
      meta: { total, limit, offset },
    };
  }

  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 10, windowSec: 60, scope: 'user', actionName: 'AUDIT_EXPORT_RATE_LIMITED' })
  @Get('export')
  async exportAuditLogs(
    @Query() query: Record<string, any>,
    @Req() req: express.Request,
    @Res() res: express.Response,
  ) {
    const user = this.assertAdminOrAuditor(req);
    const rawFormat = String(query.format || 'csv').trim().toLowerCase();
    const format: AuditLogExportFormat =
      rawFormat === 'json' || rawFormat === 'cef' ? rawFormat : 'csv';

    const filters = this.parseFilters(query);
    const result = await this.transactionLogsService.exportLogs(filters, format);
    const ip = extractClientIp(req);

    await this.transactionLogsService.recordLog({
      category: 'audit_logs',
      action: 'EXPORT_AUDIT_LOGS',
      eventId: 5602,
      severity: 'LOW',
      status: 'info',
      ipAddress: ip,
      message: `ส่งออกข้อมูล Audit Logs (${format.toUpperCase()}) จำนวน ${result.count} รายการ โดย '${user.username || 'admin'}'`,
      details: {
        format,
        exported_count: result.count,
        filters: {
          category: filters.category || null,
          event_id: filters.eventId ?? null,
          severity: filters.severity || null,
          status: filters.status || null,
          date_from: filters.dateFrom || null,
          date_to: filters.dateTo || null,
        },
        ip,
      },
      recordsCount: result.count,
      triggeredBy: `user:${user.username || 'admin'}`,
    });

    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    return res.send(result.content);
  }
}
