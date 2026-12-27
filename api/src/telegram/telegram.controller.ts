import { Controller, Post, Body, UseGuards, Req, ForbiddenException, BadRequestException } from '@nestjs/common';
import { TelegramService } from './telegram.service';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { escapeHtml } from '../common/safe-fetch.util';
import { extractClientIp } from '../common/ip.util';
import { Role } from '@prisma/client';
import * as express from 'express';

@Controller('admin/telegram')
export class TelegramController {
  constructor(
    private readonly telegramService: TelegramService,
    private readonly transactionLogsService: TransactionLogsService,
  ) {}

  @UseGuards(JwtAuthGuard, RateLimitGuard)
  @RateLimit({ limit: 5, windowSec: 60, scope: 'user', actionName: 'TELEGRAM_TEST_RATE_LIMITED' })
  @Post('test')
  async testTelegram(@Body() body: any, @Req() req: express.Request) {
    const user = req.user as any;
    if (user.role !== Role.ADMIN) {
      throw new ForbiddenException('เฉพาะผู้ดูแลระบบเท่านั้นที่ทำรายการนี้ได้');
    }

    const { telegramId, message } = body;
    if (!telegramId || !telegramId.trim()) {
      throw new BadRequestException('กรุณาระบุ Telegram ID');
    }
    if (!message || !message.trim()) {
      throw new BadRequestException('กรุณาระบุข้อความสำหรับทดสอบ');
    }

    const now = new Date();
    const dateStr = now.toLocaleDateString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'Asia/Bangkok',
    });
    const timeStr = now.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Bangkok',
    });
    const header = `🔄 <b>WorkSync</b>  ·  ${dateStr} ${timeStr} น.\n${'─'.repeat(28)}\n`;
    const testMessage = `${header}📝 ${escapeHtml(message.trim())}`;
    await this.telegramService.sendDirectMessage(telegramId.trim(), testMessage);

    await this.transactionLogsService.recordLog({
      category: 'system_alert',
      action: 'telegram_test',
      eventId: 5502,
      severity: 'INFO',
      status: 'success',
      ipAddress: extractClientIp(req),
      message: `ทดสอบส่งข้อความ Telegram โดย '${user.username || 'admin'}'`,
      details: { telegram_id_present: true },
      triggeredBy: `user:${user.username || 'admin'}`,
    });

    return { data: { success: true } };
  }
}
