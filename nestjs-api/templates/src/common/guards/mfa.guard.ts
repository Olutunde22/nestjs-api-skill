import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { ALLOW_PENDING_MFA_KEY } from '../decorators/allow-pending-mfa.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedUser } from '../types';

// OPTIONAL (decision gate 12). LOAD-BEARING when the gate is on: runs straight after the
// auth guard and refuses a session whose second factor has not been verified, on every route
// except those marked @AllowPendingMfa(). Without it a stolen password is a full session,
// and a frontend that "hides" the app until the code is entered protects nothing.
@Injectable()
export class MfaGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }

    const { user } = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    // The auth guard has already run, so a missing user is a wiring bug. Fail closed.
    if (!user) {
      throw new UnauthorizedException();
    }
    if (user.mfa === 'verified') {
      return true;
    }
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_MFA_KEY, targets)) {
      return true;
    }
    throw new ForbiddenException('A second factor is required', { errorCode: 'mfa_required' });
  }
}
