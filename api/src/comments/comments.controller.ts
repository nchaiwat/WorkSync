import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { CommentsService } from './comments.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { Role } from '@prisma/client';
import * as express from 'express';

@Controller('items/task_comments')
@UseGuards(JwtAuthGuard)
export class CommentsController {
  constructor(
    private readonly commentsService: CommentsService,
    private readonly notificationsService: NotificationsService,
    private readonly prisma: PrismaService,
  ) {}

  private resolveDisplayName(user: any): string {
    if (!user) return 'ผู้ใช้งาน';
    if (user.nickname) {
      return `${user.nickname} (${user.firstName || user.username})`;
    }
    return user.firstName || user.username || 'ผู้ใช้งาน';
  }

  @Get()
  async findAll(
    @Query() query: any,
    @Query('limit') rawLimit?: string,
    @Query('offset') rawOffset?: string,
  ) {
    const taskId = query?.filter?.task?._eq || query['filter[task][_eq]'];
    if (!taskId) {
      return { data: [] };
    }
    const limit = Math.min(100, Math.max(1, Number(rawLimit) || 100));
    const offset = Math.max(0, Number(rawOffset) || 0);
    const comments = await this.commentsService.findAllByTaskId(taskId, limit, offset);
    const formatted = comments.map((c) => ({
      id: c.id,
      task: c.task,
      user: c.user,
      message: c.message,
      created_at: c.createdAt.toISOString(),
      update_key: c.updateKey,
    }));
    return { data: formatted };
  }

  @Post()
  async create(@Body() body: any, @Req() req: express.Request) {
    const currentUser = req.user as any;
    const authorDisplay = this.resolveDisplayName(currentUser);

    const c = await this.commentsService.create({
      task: body.task,
      user: authorDisplay,
      message: body.message,
      updateKey: body.update_key,
    });

    if (body.message && body.task) {
      try {
        const task = await this.prisma.task.findUnique({
          where: { id: body.task },
          select: { title: true },
        });
        const senderName = currentUser.nickname || currentUser.firstName || currentUser.username || 'เพื่อนร่วมงาน';
        this.notificationsService.scanAndNotifyMentions(
          body.message,
          senderName,
          body.task,
          task?.title || 'ภารกิจ',
        ).catch(() => {});
      } catch {
        // ignore notification error
      }
    }

    const formatted = {
      id: c.id,
      task: c.task,
      user: c.user,
      message: c.message,
      created_at: c.createdAt.toISOString(),
      update_key: c.updateKey,
    };
    return { data: formatted };
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: express.Request) {
    const currentUser = req.user as any;
    const comment = await this.commentsService.findOne(id);
    if (!comment) {
      throw new NotFoundException('ไม่พบคอมเมนต์');
    }

    const isAdmin = currentUser.role === Role.ADMIN;
    const authorDisplay = this.resolveDisplayName(currentUser);
    const possibleOwnNames = new Set(
      [
        authorDisplay,
        currentUser.id,
        currentUser.username,
        currentUser.firstName,
        `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim(),
        currentUser.nickname,
      ]
        .filter(Boolean)
        .map((s) => String(s).trim().toLowerCase()),
    );

    if (!isAdmin && !possibleOwnNames.has(String(comment.user || '').trim().toLowerCase())) {
      throw new ForbiddenException('ไม่มีสิทธิ์ลบความคิดเห็นของผู้อื่น');
    }

    await this.commentsService.remove(id);
    return { data: { success: true } };
  }
}
