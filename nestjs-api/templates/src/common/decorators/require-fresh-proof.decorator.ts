import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { errorExample } from '../docs/api-responses';

export const REQUIRE_FRESH_PROOF_KEY = 'requireFreshProof';

// OPTIONAL (decision gate 12). Step-up: the route needs a TOTP code or a user-verified
// passkey presented recently (FRESH_PROOF_TTL), on top of being signed in. Put it on changing
// a second factor, regenerating recovery codes, adding or removing passkeys, changing roles,
// activating or deactivating users, resetting someone else's second factor, bulk messaging
// and credential exports. A recovery code never counts. See FreshProofGuard.
export const RequireFreshProof = () =>
  applyDecorators(
    SetMetadata(REQUIRE_FRESH_PROOF_KEY, true),
    ApiResponse({
      status: 403,
      description: 'Recent verification required. Prompt for a code, then retry.',
      schema: {
        example: {
          ...errorExample(403, 'Recent verification required'),
          errorCode: 'reauth_required',
        },
      },
    }),
  );
