import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOW_PENDING_MFA_KEY } from '../decorators/allow-pending-mfa.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedUser } from '../types';
import { MfaGuard } from './mfa.guard';

const user = (mfa: AuthenticatedUser['mfa']): AuthenticatedUser => ({
  id: 'u-1',
  username: 'ada',
  permissions: [],
  mfa,
});

const contextFor = (request: { user?: AuthenticatedUser }, metadata: Record<string, boolean> = {}) => {
  const reflector = { getAllAndOverride: (key: string) => metadata[key] } as unknown as Reflector;
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new MfaGuard(reflector), context };
};

describe('MfaGuard', () => {
  it('lets a verified session through', () => {
    const { guard, context } = contextFor({ user: user('verified') });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('refuses a pending session with the mfa_required code', () => {
    const { guard, context } = contextFor({ user: user('pending') });
    try {
      guard.canActivate(context);
      throw new Error('expected a refusal');
    } catch (err) {
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({ errorCode: 'mfa_required' });
    }
  });

  it('lets a pending session reach only allow-listed routes', () => {
    const { guard, context } = contextFor({ user: user('pending') }, { [ALLOW_PENDING_MFA_KEY]: true });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('treats an unrecognised state as pending', () => {
    const { guard, context } = contextFor({ user: user('anything' as AuthenticatedUser['mfa']) });
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('skips @Public() routes and fails closed when a protected route has no user', () => {
    const open = contextFor({}, { [IS_PUBLIC_KEY]: true });
    expect(open.guard.canActivate(open.context)).toBe(true);
    const closed = contextFor({});
    expect(() => closed.guard.canActivate(closed.context)).toThrow(UnauthorizedException);
  });
});
