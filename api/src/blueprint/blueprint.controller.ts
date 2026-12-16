import {
  Controller,
  Get,
  Req,
  Res,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { BlueprintService } from './blueprint.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { extractClientIp } from '../common/ip.util';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { Role } from '@prisma/client';
import * as express from 'express';

const ALLOWED_ROLES = new Set<string>([Role.ADMIN, 'ADMIN', 'SUPER_ADMIN', 'AUDITOR']);

@Controller(['api/v1/system/blueprint', 'api/system/blueprint', 'system/blueprint'])
@UseGuards(JwtAuthGuard)
export class BlueprintController {
  constructor(
    private readonly blueprintService: BlueprintService,
    private readonly transactionLogsService: TransactionLogsService,
  ) {}

  private assertAdminOrAuditor(req: express.Request): any {
    const user = req.user as any;
    const roleStr = String(user?.role || '').toUpperCase();
    if (!user || !ALLOWED_ROLES.has(roleStr)) {
      throw new ForbiddenException(
        'เฉพาะผู้ดูแลระบบหรือผู้ตรวจสอบเท่านั้นที่สามารถเข้าถึง System Blueprint ได้',
      );
    }
    return user;
  }

  @Get()
  async getBlueprint(@Req() req: express.Request) {
    const user = this.assertAdminOrAuditor(req);
    const ip = extractClientIp(req);
    const result = this.blueprintService.listSections();

    await this.transactionLogsService.recordLog({
      category: 'system_blueprint',
      action: 'VIEW_SYSTEM_BLUEPRINT',
      status: 'info',
      ipAddress: ip,
      message: `เปิดดูเอกสาร System Blueprint โดย '${user.username || 'admin'}'`,
      details: { sections_count: result.sections.length, ip },
      recordsCount: result.sections.length,
      triggeredBy: `user:${user.username || 'admin'}`,
    });

    return result;
  }

  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 10, windowSec: 60, scope: 'user', actionName: 'BLUEPRINT_EXPORT_RATE_LIMITED' })
  @Get('export')
  async exportBlueprint(@Req() req: express.Request, @Res() res: express.Response) {
    const user = this.assertAdminOrAuditor(req);
    const ip = extractClientIp(req);
    const { filename, content, sectionsCount } = this.blueprintService.exportMergedMarkdown();

    await this.transactionLogsService.recordLog({
      category: 'system_blueprint',
      action: 'EXPORT_SYSTEM_BLUEPRINT',
      status: 'info',
      ipAddress: ip,
      message: `ส่งออกเอกสาร System Blueprint (.md) โดย '${user.username || 'admin'}'`,
      details: { filename, sections_count: sectionsCount, ip },
      recordsCount: sectionsCount,
      triggeredBy: `user:${user.username || 'admin'}`,
    });

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(content);
  }
}
