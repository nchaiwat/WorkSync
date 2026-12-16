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
  ForbiddenException,
  UseInterceptors,
  UploadedFile,
  Sse,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { TasksService } from './tasks.service';
import { UsersService } from '../users/users.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import * as express from 'express';
import { Role } from '@prisma/client';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import * as path from 'path';
import * as fs from 'fs';

@Controller('items/tasks')
export class TasksController {
  constructor(
    private readonly tasksService: TasksService,
    private readonly usersService: UsersService,
  ) {}

  private async formatTasks(tasks: any[], loggedInUserId?: string) {
    const users = await this.usersService.findAll();
    const userMap = new Map(users.map((u) => [u.id, u]));

    const formatCreator = (id: string) => {
      if (!id) return null;
      const u = userMap.get(id);
      if (!u) return id;
      const nick = u.nickname ? `${u.nickname} ` : '';
      return `${nick}(${u.firstName})/${u.department || 'ไม่ระบุแผนก'}`;
    };

    const taskIds = tasks.map((t) => t.id);
    const readMap = loggedInUserId
      ? await this.tasksService.getReadMapForUser(loggedInUserId, taskIds)
      : new Map<string, Date>();

    return tasks.map((t) => {
      const lastReadAt = readMap.get(t.id);
      const isUnread = lastReadAt
        ? new Date(t.updatedAt || t.createdAt).getTime() > new Date(lastReadAt).getTime()
        : true;

      return {
        id: t.id,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        progress: t.progress,
        deadline: t.deadline ? t.deadline.toISOString() : null,
        avatar_url: t.avatarUrl,
        collaborators: t.collaborators,
        creator_id: t.createdBy,
        created_by_name: formatCreator(t.createdBy),
        created_at: t.createdAt.toISOString(),
        updated_at: t.updatedAt.toISOString(),
        assignee: t.assignee,
        manager: t.manager,
        latest_update: t.latestUpdate,
        project_owner: t.projectOwner,
        previous_progress: t.previousProgress,
        is_archived: t.isArchived,
        archive_reason: t.archiveReason,
        is_unread: isUnread,
        last_read_at: lastReadAt ? lastReadAt.toISOString() : null,
        subtasks: t.subtasks || [],
        recurrence: t.recurrence || 'none',
        activities: t.activities ? t.activities.map((a: any) => ({
          id: a.id,
          user_name: a.userName,
          action: a.action,
          details: a.details,
          created_at: a.createdAt.toISOString(),
        })) : [],
        likes: t.likes ? t.likes.map((l: any) => {
          const u = l.user || userMap.get(l.userId);
          if (!u) return { user_id: l.userId };
          const displayName = (() => {
            const nick = u.nickname ? `${u.nickname} ` : '';
            const first = u.firstName || u.username || '';
            const dept = u.department || 'IT';
            return `${nick}(${first})/${dept}`;
          })();
          return {
            user_id: l.userId,
            username: u.username,
            first_name: u.firstName,
            nickname: u.nickname,
            department: u.department,
            formatted_name: displayName,
            target_type: l.targetType,
            target_id: l.targetId
          };
        }) : [],
      };
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  async findAll(@Query() query: any, @Req() req: express.Request) {
    const user = req.user as any;
    const status = query?.filter?.status?._eq || query['filter[status][_eq]'];
    const assignee = query?.filter?.assignee?._eq || query['filter[assignee][_eq]'];
    const createdBy = query?.filter?.created_by?._eq || query['filter[created_by][_eq]'];
    
    // Parse is_archived filter
    const isArchivedQuery = query?.filter?.is_archived?._eq || query['filter[is_archived][_eq]'];
    const isArchived = isArchivedQuery === 'true' || isArchivedQuery === true;

    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 100));
    const offset = Math.max(0, Number(query?.offset) || 0);

    const { tasks, total } = await this.tasksService.findAllPaginated({
      status,
      assignee,
      isArchived,
      createdBy,
      limit,
      offset,
    });
    const formatted = await this.formatTasks(tasks, user.id);

    return {
      data: formatted,
      meta: {
        total,
        limit,
        offset,
      },
    };
  }

  @UseGuards(JwtAuthGuard)
  @Sse('stream')
  streamEvents(): Observable<any> {
    return this.tasksService.getEventStream().pipe(
      map((evt) => ({ data: JSON.stringify(evt) })),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async findOne(@Param('id') id: string, @Req() req: express.Request) {
    const user = req.user as any;
    const t = await this.tasksService.findOne(id);
    const formatted = await this.formatTasks([t], user.id);
    return { data: formatted[0] };
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  async create(@Body() body: any, @Req() req: express.Request) {
    // Automatically set createdBy to the user making the request
    const user = req.user as any;
    body.created_by = user.id;

    const t = await this.tasksService.create(body);
    const finalTask = await this.tasksService.findOne(t.id);
    const formatted = await this.formatTasks([finalTask], user.id);
    return { data: formatted[0] };
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: any, @Req() req: express.Request) {
    const t = await this.tasksService.findOne(id);
    const user = req.user as any;

    const isAdmin = user.role === Role.ADMIN || user.role === 'ADMIN';
    const isCreator = t.createdBy === user.id;
    const isAssignee = (() => {
      const u = user;
      const nick = u.nickname ? `${u.nickname} ` : '';
      const first = u.firstName || u.username || '';
      const dept = u.department || 'IT';
      const formatted = `${nick}(${first})/${dept}`;
      return (
        t.assignee === formatted ||
        t.assignee === u.firstName ||
        t.assignee === u.username ||
        (u.firstName && t.assignee.includes(`(${u.firstName})`)) ||
        (u.username && t.assignee.includes(`(${u.username})`)) ||
        (u.nickname && t.assignee.startsWith(u.nickname))
      );
    })();

    // Enforce edit permissions: Admin, Creator, or Assignee can update
    if (!isAdmin && !isCreator && !isAssignee) {
      throw new ForbiddenException('ไม่มีสิทธิ์แก้ไขงานที่คุณไม่ได้เป็นคนสร้างหรือผู้รับผิดชอบ (ทำได้เพียงคอมเมนต์)');
    }

    // Map snake_case to camelCase
    if (body.is_archived !== undefined) {
      body.isArchived = body.is_archived === 'true' || body.is_archived === true;
    }
    if (body.archive_reason !== undefined) {
      body.archiveReason = body.archive_reason;
    }

    const updaterDisplayName = user.nickname
      ? `${user.nickname} (${user.firstName})`
      : user.firstName || user.username;

    await this.tasksService.update(id, body, updaterDisplayName);
    const finalTask = await this.tasksService.findOne(id);
    const formatted = await this.formatTasks([finalTask], user.id);
    return { data: formatted[0] };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/like')
  async toggleLike(@Param('id') id: string, @Body() body: any, @Req() req: express.Request) {
    const user = req.user as any;
    const { target_type, target_id } = body;
    const updated = await this.tasksService.addLike(id, user.id, target_type, target_id);
    const formatted = await this.formatTasks([updated], user.id);
    return { data: formatted[0] };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/read')
  async markAsRead(@Param('id') id: string, @Req() req: express.Request) {
    const user = req.user as any;
    await this.tasksService.markAsRead(id, user.id);
    return { data: { success: true } };
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  async remove(@Param('id') id: string, @Body() body: any, @Req() req: express.Request) {
    const t = await this.tasksService.findOne(id);
    const user = req.user as any;

    if (user.role !== Role.ADMIN && t.createdBy !== user.id) {
      throw new ForbiddenException('ไม่มีสิทธิ์ลบงานที่คุณไม่ได้เป็นคนสร้าง');
    }

    const reason = body?.reason || 'ไม่ระบุเหตุผล';
    const deleterName = user.nickname || user.firstName || user.username;

    // Notify Telegram before deleting the record
    await this.tasksService.notifyTaskDeleted(t, deleterName, reason);

    await this.tasksService.remove(id);
    return { data: { success: true } };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (req: any, file: any, cb: any) => {
          const dir = path.join(process.cwd(), 'uploads');
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          cb(null, dir);
        },
        filename: (req: any, file: any, cb: any) => {
          const taskId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
          const timestamp = Date.now();
          const ext = path.extname(file.originalname).toLowerCase();
          const baseName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9]/g, '_');
          cb(null, `task-${taskId}-${timestamp}-${baseName}${ext}`);
        },
      }),
      fileFilter: (req: any, file: any, cb: any) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const allowedExts = new Set([
          '.jpg', '.jpeg', '.png', '.gif', '.webp',
          '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
          '.txt', '.csv', '.zip',
        ]);
        const blockedExts = new Set(['.html', '.htm', '.svg', '.js', '.mjs', '.php', '.sh', '.exe']);
        if (blockedExts.has(ext) || !allowedExts.has(ext)) {
          return cb(new ForbiddenException('ไม่รองรับการอัปโหลดไฟล์ประเภทนี้'), false);
        }
        cb(null, true);
      },
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    }),
  )
  async uploadFile(
    @Param('id') id: string,
    @UploadedFile() file: any,
    @Req() req: express.Request,
  ) {
    const t = await this.tasksService.findOne(id);
    const user = req.user as any;
    const isAdmin = user.role === Role.ADMIN || user.role === 'ADMIN';
    const isCreator = t.createdBy === user.id;
    const isInvolved = (() => {
      const first = user.firstName || user.username || '';
      const uname = user.username || '';
      const nick = user.nickname || '';
      const haystack = `${t.assignee || ''} ${t.manager || ''} ${JSON.stringify(t.collaborators || [])}`;
      return (
        (first && haystack.includes(first)) ||
        (uname && haystack.includes(uname)) ||
        (nick && haystack.includes(nick))
      );
    })();
    if (!isAdmin && !isCreator && !isInvolved) {
      if (file?.path && fs.existsSync(file.path)) {
        try { fs.unlinkSync(file.path); } catch {}
      }
      throw new ForbiddenException('ไม่มีสิทธิ์อัปโหลดไฟล์ในงานนี้');
    }

    if (!file) {
      throw new Error('กรุณาเลือกไฟล์');
    }
    const fileUrl = `/uploads/${file.filename}`;
    return {
      data: {
        url: fileUrl,
        filename: file.originalname,
      }
    };
  }
}
