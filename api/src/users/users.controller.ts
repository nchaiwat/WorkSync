import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { TelegramService } from '../telegram/telegram.service';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { escapeHtml } from '../common/safe-fetch.util';
import { extractClientIp } from '../common/ip.util';
import * as express from 'express';
import { Role } from '@prisma/client';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import * as path from 'path';
import * as fs from 'fs';

@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly telegramService: TelegramService,
    private readonly transactionLogsService: TransactionLogsService,
  ) {}

  private parseRole(rawRole: any): Role {
    const val = String(rawRole || '').trim().toLowerCase();
    if (val === 'admin' || val === 'administrator' || val === 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0') {
      return Role.ADMIN;
    }
    if (val === 'auditor') {
      return Role.AUDITOR;
    }
    return Role.USER;
  }

  private formatRoleDto(role: Role) {
    if (role === Role.ADMIN) {
      return { id: 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0', name: 'Administrator' };
    }
    if (role === Role.AUDITOR) {
      return { id: 'auditor', name: 'Auditor' };
    }
    return { id: 'user', name: 'User' };
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  async findAll(@Query('limit') rawLimit?: string, @Query('offset') rawOffset?: string) {
    const limit = Math.min(100, Math.max(1, Number(rawLimit) || 100));
    const offset = Math.max(0, Number(rawOffset) || 0);

    const [users, total] = await Promise.all([
      this.usersService.findPaginated(limit, offset),
      this.usersService.countAll(),
    ]);

    const formatted = users.map((u) => ({
      id: u.id,
      email: u.email,
      username: u.username,
      first_name: u.firstName,
      last_name: u.lastName,
      nickname: u.nickname,
      status: u.status,
      role: this.formatRoleDto(u.role),
      department: u.department,
      position: u.position,
      avatar_url: u.avatarUrl,
      telegram_id: u.telegramId,
      is_ad_auth: (u as any).isAdAuth ?? false,
      last_access: (u as any).lastAccess ? (u as any).lastAccess.toISOString() : null,
      created_at: u.createdAt.toISOString(),
    }));
    return { data: formatted, meta: { total, limit, offset } };
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  async create(@Body() body: any, @Req() req: express.Request) {
    const currentUser = req.user as any;
    if (currentUser.role !== Role.ADMIN) {
      throw new ForbiddenException('เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถสร้างผู้ใช้ได้');
    }

    const user = await this.usersService.create({
      email: body.email || null,
      username: body.username,
      password: body.password,
      nickname: body.nickname || null,
      firstName: body.first_name || '',
      lastName: body.last_name || '',
      role: this.parseRole(body.role),
      department: body.department,
      position: body.position,
      telegramId: body.telegram_id || null,
      isAdAuth: body.is_ad_auth === true || body.is_ad_auth === 'true',
      status: body.status || 'active',
    });

    await this.transactionLogsService.recordLog({
      category: 'identity',
      action: 'user_created',
      eventId: 4720,
      severity: 'LOW',
      status: 'success',
      ipAddress: extractClientIp(req),
      message: `สร้างบัญชีผู้ใช้ใหม่ '${user.username}' โดย '${currentUser.username}'`,
      details: {
        target_username: user.username,
        role: user.role,
        is_ad_auth: user.isAdAuth,
      },
      triggeredBy: `user:${currentUser.username}`,
      targetUsername: user.username,
    });

    return {
      data: {
        id: user.id,
        email: user.email,
        username: user.username,
        first_name: user.firstName,
        last_name: user.lastName,
        nickname: user.nickname,
        role: user.role.toLowerCase(),
        telegram_id: user.telegramId,
      },
    };
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: any, @Req() req: express.Request) {
    const currentUser = req.user as any;
    const isAdmin = currentUser.role === Role.ADMIN;
    if (!isAdmin && currentUser.id !== id) {
      throw new ForbiddenException('ไม่มีสิทธิ์แก้ไขข้อมูลผู้ใช้อื่น');
    }

    const targetUser = await this.usersService.findOneById(id);
    if (!targetUser) {
      throw new ForbiddenException('ไม่พบผู้ใช้งาน');
    }

    // Explicit Allowlist (OWASP API3 BOPLA / Anti-Mass Assignment)
    const updates: any = {};
    if (body.email !== undefined) updates.email = body.email || null;
    if (body.password) updates.password = body.password;
    if (body.nickname !== undefined) updates.nickname = body.nickname || null;
    if (body.first_name !== undefined) updates.firstName = body.first_name;
    if (body.last_name !== undefined) updates.lastName = body.last_name;
    if (body.telegram_id !== undefined) updates.telegramId = body.telegram_id || null;
    if (body.email_digest_enabled !== undefined) {
      updates.emailDigestEnabled = body.email_digest_enabled === true || body.email_digest_enabled === 'true';
    }
    if (body.email_digest_time !== undefined) updates.emailDigestTime = body.email_digest_time || '08:30';
    if (body.email_digest_types !== undefined) updates.emailDigestTypes = body.email_digest_types;

    // Privileged fields restricted strictly to ADMIN
    let effectiveRole: Role = targetUser.role;
    if (isAdmin) {
      if (body.username !== undefined && body.username) updates.username = body.username;
      if (body.department !== undefined) updates.department = body.department;
      if (body.position !== undefined) updates.position = body.position;
      if (body.status !== undefined && body.status) updates.status = body.status;
      if (body.is_ad_auth !== undefined) {
        updates.isAdAuth = body.is_ad_auth === true || body.is_ad_auth === 'true';
      }
      if (body.role !== undefined && body.role !== '') {
        effectiveRole = this.parseRole(body.role);
        updates.role = effectiveRole;
        if (effectiveRole === Role.ADMIN) {
          updates.pinCode = null;
        }
      }
    }

    // PIN Policy (User Requirement #1): Only ADMIN is forbidden from setting/using PIN
    if (body.pin_code !== undefined) {
      const hasPinValue = body.pin_code !== null && String(body.pin_code).trim() !== '';
      if (hasPinValue && effectiveRole === Role.ADMIN) {
        throw new ForbiddenException('บัญชีผู้ดูแลระบบ (Admin) ไม่ได้รับอนุญาตให้ตั้งค่า PIN Code');
      }
      if (effectiveRole !== Role.ADMIN) {
        updates.pinCode = hasPinValue ? String(body.pin_code).trim() : null;
      }
    }

    const user = await this.usersService.update(id, updates);
    const ip = extractClientIp(req);
    const changedKeys = Object.keys(updates).filter((k) => k !== 'password' && k !== 'pinCode');
    let recordedSpecific = false;

    if (updates.role !== undefined && updates.role !== targetUser.role) {
      recordedSpecific = true;
      await this.transactionLogsService.recordLog({
        category: 'identity',
        action: 'user_role_changed',
        eventId: 4728,
        severity: 'HIGH',
        status: 'warning',
        ipAddress: ip,
        message: `เปลี่ยนบทบาทผู้ใช้ '${user.username}' จาก ${targetUser.role} เป็น ${user.role} โดย '${currentUser.username}'`,
        details: {
          target_username: user.username,
          old_role: targetUser.role,
          new_role: user.role,
        },
        triggeredBy: `user:${currentUser.username}`,
        targetUsername: user.username,
      });
    }

    if (updates.status !== undefined && updates.status !== targetUser.status) {
      recordedSpecific = true;
      const isEnabling = updates.status === 'active';
      await this.transactionLogsService.recordLog({
        category: 'identity',
        action: isEnabling ? 'user_enabled' : 'user_disabled',
        eventId: isEnabling ? 4722 : 4725,
        severity: isEnabling ? 'LOW' : 'HIGH',
        status: isEnabling ? 'success' : 'warning',
        ipAddress: ip,
        message: isEnabling
          ? `เปิดใช้งานบัญชีผู้ใช้ '${user.username}' โดย '${currentUser.username}'`
          : `ปิดใช้งาน/ระงับสิทธิ์บัญชีผู้ใช้ '${user.username}' โดย '${currentUser.username}'`,
        details: {
          target_username: user.username,
          old_status: targetUser.status,
          new_status: updates.status,
        },
        triggeredBy: `user:${currentUser.username}`,
        targetUsername: user.username,
      });
    }

    if (updates.password !== undefined && isAdmin && currentUser.id !== id) {
      recordedSpecific = true;
      await this.transactionLogsService.recordLog({
        category: 'identity',
        action: 'admin_reset_password',
        eventId: 4724,
        severity: 'MEDIUM',
        status: 'warning',
        ipAddress: ip,
        message: `ผู้ดูแลระบบ '${currentUser.username}' รีเซ็ตรหัสผ่านให้ '${user.username}'`,
        details: { target_username: user.username },
        triggeredBy: `user:${currentUser.username}`,
        targetUsername: user.username,
      });
    }

    if (!recordedSpecific) {
      await this.transactionLogsService.recordLog({
        category: 'identity',
        action: 'user_profile_updated',
        eventId: 4738,
        severity: 'LOW',
        status: 'info',
        ipAddress: ip,
        message: `แก้ไขข้อมูลโปรไฟล์ผู้ใช้ '${user.username}' โดย '${currentUser.username}'`,
        details: { target_username: user.username, changed_fields: changedKeys },
        triggeredBy: `user:${currentUser.username}`,
        targetUsername: user.username,
      });
    }

    return {
      data: {
        id: user.id,
        email: user.email,
        username: user.username,
        first_name: user.firstName,
        last_name: user.lastName,
        nickname: user.nickname,
        status: user.status,
        role: this.formatRoleDto(user.role),
        department: user.department,
        position: user.position,
        telegram_id: user.telegramId,
        is_ad_auth: (user as any).isAdAuth ?? false,
        email_digest_enabled: (user as any).emailDigestEnabled ?? false,
        email_digest_time: (user as any).emailDigestTime ?? '08:30',
        email_digest_types: (user as any).emailDigestTypes ?? ['my_tasks', 'involved_tasks', 'assigned_by_me'],
      },
    };
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: express.Request) {
    const currentUser = req.user as any;
    if (currentUser.role !== Role.ADMIN) {
      throw new ForbiddenException('เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถลบผู้ใช้ได้');
    }
    const target = await this.usersService.findOneById(id);
    await this.usersService.remove(id);
    await this.transactionLogsService.recordLog({
      category: 'identity',
      action: 'user_deleted',
      eventId: 4726,
      severity: 'HIGH',
      status: 'warning',
      ipAddress: extractClientIp(req),
      message: `ลบบัญชีผู้ใช้ '${target?.username || id}' โดย '${currentUser.username}'`,
      details: { target_username: target?.username || id },
      triggeredBy: `user:${currentUser.username}`,
      targetUsername: target?.username || id,
    });
    return { data: { success: true } };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/avatar')
  @UseInterceptors(
    FileInterceptor('avatar', {
      storage: diskStorage({
        destination: (req: any, file: any, cb: any) => {
          const dir = path.join(process.cwd(), 'uploads');
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          // Clean up existing avatar files for this user to avoid duplicates with different extensions
          const userId = req.params.id;
          try {
            fs.readdirSync(dir).forEach((f) => {
              if (f.startsWith(`avatar-${userId}`)) {
                try {
                  fs.unlinkSync(path.join(dir, f));
                } catch (err) {
                  // ignore
                }
              }
            });
          } catch (e) {
            // ignore
          }
          cb(null, dir);
        },
        filename: (req: any, file: any, cb: any) => {
          const userId = req.params.id;
          const ext = path.extname(file.originalname).toLowerCase();
          cb(null, `avatar-${userId}${ext}`);
        },
      }),
      fileFilter: (req: any, file: any, cb: any) => {
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const ext = path.extname(file.originalname).toLowerCase();
        const mime = file.mimetype;
        if (allowedTypes.test(ext) && allowedTypes.test(mime)) {
          cb(null, true);
        } else {
          cb(new Error('รองรับเฉพาะไฟล์รูปภาพเท่านั้น (jpg, jpeg, png, gif, webp)'), false);
        }
      },
      limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
    }),
  )
  async uploadAvatar(
    @Param('id') id: string,
    @UploadedFile() file: any,
    @Req() req: express.Request,
  ) {
    const currentUser = req.user as any;
    if (currentUser.role !== Role.ADMIN && currentUser.id !== id) {
      throw new ForbiddenException('ไม่มีสิทธิ์แก้ไขข้อมูลผู้ใช้อื่น');
    }
    if (!file) {
      throw new Error('กรุณาเลือกไฟล์รูปภาพ');
    }

    const avatarUrl = `/uploads/${file.filename}`;
    await this.usersService.update(id, { avatarUrl });
    return { data: { avatar_url: avatarUrl } };
  }

  @UseGuards(JwtAuthGuard, RateLimitGuard)
  @RateLimit({ limit: 5, windowSec: 60, scope: 'user', actionName: 'ANNOUNCE_RATE_LIMITED' })
  @Post('announce')
  async announce(@Body() body: any, @Req() req: express.Request) {
    const currentUser = req.user as any;
    if (currentUser.role !== Role.ADMIN) {
      throw new ForbiddenException('เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถประกาศได้');
    }

    const { message, targetUserIds } = body;
    if (!message || !message.trim()) {
      throw new BadRequestException('กรุณาระบุข้อความประกาศ');
    }
    if (!targetUserIds || !Array.isArray(targetUserIds) || targetUserIds.length === 0) {
      throw new BadRequestException('กรุณาระบุผู้รับประกาศ');
    }

    // Fetch target users to get their Telegram IDs
    const allUsers = await this.usersService.findAll();
    const receivers = allUsers.filter((u) => targetUserIds.includes(u.id));
    const telegramIds = receivers
      .map((u) => u.telegramId)
      .filter((id): id is string => !!id && id.trim() !== '');

    if (telegramIds.length > 0) {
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
      const formattedMessage = `${header}📢 <b>ประกาศสำคัญ!</b>\n\n${escapeHtml(message.trim())}`;
      await this.telegramService.broadcastNotification(telegramIds, formattedMessage);
    }

    await this.transactionLogsService.recordLog({
      category: 'system_alert',
      action: 'telegram_announce',
      eventId: 5502,
      severity: 'INFO',
      status: 'success',
      ipAddress: extractClientIp(req),
      message: `ส่งประกาศระบบผ่าน Telegram ไปยัง ${telegramIds.length} ผู้รับ โดย '${currentUser.username}'`,
      details: { recipients_count: telegramIds.length },
      recordsCount: telegramIds.length,
      triggeredBy: `user:${currentUser.username}`,
    });

    return { data: { success: true, sentCount: telegramIds.length } };
  }
}
