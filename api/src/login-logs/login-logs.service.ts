import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class LoginLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async findPaginated(limit = 100, offset = 0) {
    const take = Math.min(100, Math.max(1, limit));
    const skip = Math.max(0, offset);
    const [logs, total] = await Promise.all([
      this.prisma.loginLog.findMany({
        orderBy: {
          createdAt: 'desc',
        },
        take,
        skip,
      }),
      this.prisma.loginLog.count(),
    ]);
    return { logs, total };
  }
}
