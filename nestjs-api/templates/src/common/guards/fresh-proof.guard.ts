import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AppConfig } from '../../config/configuration';
import { AuditService } from '../../modules/audit/audit.service';
import { REQUIRE_FRESH_PROOF_KEY } from '../decorators/require-fresh-proof.decorator';
import { AuthenticatedUser } from '../types';

// OPTIONAL (decision gate 12). Step-up ("sudo mode"). Registered after the auth, MFA and
// permissions guards, so a caller without the permission gets a plain 403 and never a prompt
// for a code they could not use anyway.
//
// LOAD-BEARING: `freshProofAt` is set only when a TOTP code or a user-verified passkey is
// accepted, never by a recovery code. A recovery code is a break-glass for signing in;
// letting it authorise a sensitive change means anyone holding the printout can do both.
@Injectable()
export class FreshProofGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_FRESH_PROOF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const ttlSeconds = this.config.get('mfa', { infer: true }).freshProofTtl;
    const provedAt = request.user?.freshProofAt;
    const ageSeconds = provedAt === undefined ? Infinity : Date.now() / 1000 - provedAt;
    // A timestamp in the future is a bug or tampering, not a fresh proof.
    if (ageSeconds >= 0 && ageSeconds <= ttlSeconds) {
      return true;
    }

    await this.audit.record({
      actorId: request.user?.id,
      action: `${request.method} ${request.route?.path ?? request.url}`,
      outcome: 'denied',
      summary: 'Fresh proof required',
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
    // The client handles this code by prompting for a code or passkey, then retrying.
    throw new ForbiddenException('Recent verification required', { errorCode: 'reauth_required' });
  }
}
