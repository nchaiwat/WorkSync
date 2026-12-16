import { Controller, Get, Query, Req, UseGuards, ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LoginLogsService } from './login-logs.service';
import { Role } from '@prisma/client';
import * as express from 'express';

@Controller('auth/login-logs')
export class LoginLogsController {
  constructor(private readonly loginLogsService: LoginLogsService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  async getLoginLogs(
    @Req() req: express.Request,
    @Query('limit') rawLimit?: string,
    @Query('offset') rawOffset?: string,
  ) {
    const currentUser = req.user as any;
    if (currentUser.role !== Role.ADMIN && currentUser.role !== Role.AUDITOR) {
      throw new ForbiddenException('เฉพาะผู้ดูแลระบบหรือผู้ตรวจสอบเท่านั้นที่สามารถดูประวัติการเข้าใช้งานได้');
    }
    const limit = Math.min(100, Math.max(1, Number(rawLimit) || 100));
    const offset = Math.max(0, Number(rawOffset) || 0);
    const { logs, total } = await this.loginLogsService.findPaginated(limit, offset);
    return { data: logs, meta: { total, limit, offset } };
  }
}
