import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_MFA_KEY = 'allowPendingMfa';

// OPTIONAL (decision gate 12). Marks a route a session may call before its second factor is
// verified: enrol, confirm, verify, recovery-code sign-in, logout, me. Keep this list short
// and obvious in review; every other route refuses a pending session (see MfaGuard).
export const AllowPendingMfa = () => SetMetadata(ALLOW_PENDING_MFA_KEY, true);
