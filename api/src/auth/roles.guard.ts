import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { ROLES_KEY } from './roles.decorator';

export function assertNotAuditorWrite(user: any): void {
  const roleStr = String(user?.role || '').toUpperCase();
  if (roleStr === Role.AUDITOR) {
    throw new ForbiddenException('บัญชีผู้ตรวจสอบ (AUDITOR) มีสิทธิ์อ่านข้อมูลเท่านั้น');
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const req = context.switchToHttp().getRequest<any>();
    const user = req?.user;
    if (!user) {
      throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงทรัพยากรนี้');
    }

    const method = String(req.method || 'GET').toUpperCase();
    const path = String(req.path || req.url || '');
    const isMutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    const isSessionKeepAliveOrLogout =
      path.includes('/auth/logout') ||
      path.includes('/auth/sso/logout') ||
      path.includes('/auth/session/ping');

    if (isMutating && !isSessionKeepAliveOrLogout) {
      assertNotAuditorWrite(user);
    }

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const userRole = String(user.role || '').toUpperCase() as Role;
    if (!requiredRoles.includes(userRole)) {
      throw new ForbiddenException('คุณไม่มีสิทธิ์ดำเนินการในฟังก์ชันนี้');
    }

    return true;
  }
}
