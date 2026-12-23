import type { PermissionKey } from './permissions';

// OPTIONAL (decision gate 12): 'pending' after the first factor, 'verified' once the second
// is proven (or immediately, for a user the gate does not require one from). Anything the
// strategy does not recognise is treated as 'pending'.
export type MfaState = 'pending' | 'verified';

export interface AuthenticatedUser {
  id: string;
  username: string;
  permissions: PermissionKey[];
  // OPTIONAL (decision gate 12).
  mfa: MfaState;
  // OPTIONAL (decision gate 12): unix seconds of the last TOTP or user-verified passkey proof.
  // Never set by a recovery code. Read by FreshProofGuard.
  freshProofAt?: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
