import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { assertNotAuditorWrite } from './roles.guard';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const ok = (await super.canActivate(context)) as boolean;
    if (!ok) return false;

    const req = context.switchToHttp().getRequest<any>();
    const method = String(req?.method || 'GET').toUpperCase();
    const path = String(req?.path || req?.url || '');
    const isMutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    const isSessionKeepAliveOrLogout =
      path.includes('/auth/logout') ||
      path.includes('/auth/sso/logout') ||
      path.includes('/auth/session/ping');

    if (isMutating && !isSessionKeepAliveOrLogout) {
      assertNotAuditorWrite(req?.user);
    }

    return true;
  }
}
