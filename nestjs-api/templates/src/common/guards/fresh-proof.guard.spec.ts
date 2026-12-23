import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AppConfig } from '../../config/configuration';
import { AuditService } from '../../modules/audit/audit.service';
import { REQUIRE_FRESH_PROOF_KEY } from '../decorators/require-fresh-proof.decorator';
import { AuthenticatedUser } from '../types';
import { FreshProofGuard } from './fresh-proof.guard';

const NOW = Date.UTC(2026, 0, 31, 10, 0, 0);
const nowSeconds = NOW / 1000;

const setup = (freshProofAt: number | undefined, required = true) => {
  const request = {
    method: 'POST',
    url: '/api/things',
    ip: '203.0.113.7',
    headers: {},
    user: { id: 'u-1', username: 'ada', permissions: [], mfa: 'verified', freshProofAt } as AuthenticatedUser,
  };
  const reflector = {
    getAllAndOverride: (key: string) => (key === REQUIRE_FRESH_PROOF_KEY ? required : undefined),
  } as unknown as Reflector;
  const config = { get: () => ({ freshProofTtl: 600 }) } as unknown as ConfigService<AppConfig, true>;
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const guard = new FreshProofGuard(reflector, config, audit as unknown as AuditService);
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard, context, audit };
};

describe('FreshProofGuard', () => {
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
  afterEach(() => jest.restoreAllMocks());

  it('ignores routes that do not ask for a fresh proof', async () => {
    const { guard, context } = setup(undefined, false);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('accepts a proof inside the window', async () => {
    const { guard, context } = setup(nowSeconds - 599);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it.each([
    ['older than the window', nowSeconds - 601],
    ['never given', undefined],
    ['dated in the future', nowSeconds + 60],
  ])('answers 403 reauth_required when the proof is %s, and records it', async (_label, at) => {
    const { guard, context, audit } = setup(at);
    const refusal = await guard.canActivate(context).catch((err: unknown) => err);
    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toMatchObject({ errorCode: 'reauth_required' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'denied', actorId: 'u-1' }));
  });
});
