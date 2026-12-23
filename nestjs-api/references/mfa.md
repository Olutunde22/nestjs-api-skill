# Second factor (MFA)

Decision gate 12. Read it before touching sign-in, because the answer changes the guard order,
what a session is allowed to do before it is finished, and which routes need a fresh proof.

| Answer | Means |
|---|---|
| Required for everyone | Every user enrols on first sign-in; nobody reaches the app without a second factor. |
| Required for privileged roles, optional for others | The permission set (or a role flag) decides at sign-in whether the session is `pending`. |
| Optional | Users opt in. A user without a factor gets a `verified` session straight from the first factor. |
| None | Skip this file. Everything below is `OPTIONAL (decision gate 12)` in the templates. |

Default: **required** when the API has staff or privileged users, otherwise **optional**.

Passkeys (WebAuthn) layer on top of this decision; they do not replace it. A passkey is either
a first factor (sign in without a password) or a step-up proof, and the TOTP flow below stays
as the second factor and the fallback.

## The model

A session has an MFA state. After the first factor (password, magic link, passkey) it is
**`pending`**. After a second factor is proven it is **`verified`**. A pending session is
half a credential: it may enrol, verify, sign out and say who it is, and nothing else.

```
first factor ──► pending ──► enrol ──► confirm (first code) ──► verified
                    │                                              ▲
                    └──────────► verify (TOTP or recovery code) ───┘
```

- **A user who requires a factor but has none** gets a pending session and can reach only the
  enrolment routes. This is forced enrolment: there is no "skip for now" for a required user.
- **A user who does not require one** (gate answer "optional", or an unprivileged user under
  "privileged roles") gets `verified` at once, and can enrol later from settings.
- Decide the state **server-side, at sign-in**. Never read it from a request field.

## Passport JWT (gate 4, default)

The templates implement this path.

1. **Sign-in** issues an access token with an `mfa` claim: `'pending'` or `'verified'`. Pending
   tokens get a short lifetime (`MFA_PENDING_TTL`, 5 minutes) and no refresh token.
2. **`JwtStrategy.validate()`** copies the claim onto `req.user.mfa` and **fails closed**: a
   missing or unrecognised value is `'pending'`. It should also reload the user, so a reset
   second factor stops a `verified` token at once.
3. **`MfaGuard`** is a global guard registered straight after the auth guard. It refuses a
   pending session with 403 `{ errorCode: 'mfa_required' }` on every route except those marked
   `@AllowPendingMfa()`: enrol, confirm, verify, recovery sign-in, logout, `me`. Public routes
   are skipped.
4. **Success re-issues.** Confirming enrolment or verifying a code returns a **new** token
   with `mfa: 'verified'` and sets the cookies again. Never upgrade the old token in place or
   accept a client-supplied claim: the pending token a thief holds must stay pending. If you
   keep server-side sessions or a token version, rotate the id here.
5. **Refresh** re-issues `mfa: 'verified'` only after reloading the user and checking their
   second factor still exists (a reset one ends the session). It never copies or renews `fpa`:
   a fresh proof comes only from a code or a user-verified passkey, never from a refresh.
6. Guard order: `throttle → auth → mfa → permissions → fresh proof`.

A controller marked `@AllowPendingMfa()` at class level is the allow-list. None of its routes
is `@Public()`: the pending token is what identifies the user.

| Route | Does | Throttle |
|---|---|---|
| `POST auth/mfa/enrol` | Stores an unconfirmed encrypted secret; returns `{ secret, otpauthUri }` once, via `@ExposeCredentials('secret')`. | default |
| `POST auth/mfa/confirm` | A valid first code activates it; returns recovery codes once, via `@ExposeCredentials('recoveryCodes')`, and a new `verified` token. | `@StrictThrottle()` |
| `POST auth/mfa/verify` | TOTP code; returns a new `verified` token with `freshProofAt`. | `@StrictThrottle()` |
| `POST auth/mfa/recovery` | Recovery code; returns a new `verified` token **without** `freshProofAt`. | `@StrictThrottle()` |

Regenerating recovery codes (`@RequireFreshProof()`) returns them the same way. Each of these
handlers names the one field it returns with `@ExposeCredentials(...)`; never turn the
stripping interceptor off for them.

Disabling or replacing a factor is **not** on that controller (a pending session must not
reach it) and carries `@RequireFreshProof()`.

## `@nestjs/authentication` (gate 4, option 2)

The package ships the machinery. Use it; don't rebuild it.

- **`MfaService`**: `enroll()`, `confirm()`, `verifyTotp()`, `generateRecoveryCodes()`,
  `verifyRecoveryCode()`, `disable()`, `reencrypt()`. It already encrypts secrets
  (AES-256-GCM, key list, re-encrypted on use), refuses replayed time steps, counts failures
  per account with a lockout, and hashes recovery codes. Configure it with the `mfa` module
  option (`encryption: { keys }` newest first, `issuer`, `maxAttempts`, `lockoutWindow`,
  `pendingTtl`) and register an `MfaStore` for production.
- **`SignInService`**: `signIn()` turns a first factor into a session and returns an
  `mfa: 'pending'` session for a user with a confirmed authenticator. `completeMfa({ code })`
  or `{ recoveryCode }` rotates it to `verified` under a new id; `confirmMfa()` does the same
  for enrolment. That is the "re-issue, never upgrade" rule, done for you.
- **`@Authenticate({ mfa: true })`** requires a session that completed MFA (or a JWT whose
  `amr` includes `mfa`, `otp` or `hwk`). Put it on every route that must not be reachable
  pending. Its own guard is the global one; do not add a Passport guard beside it.
- **Passkeys**: `PasskeyService` (`registrationOptions`, `verifyRegistration`,
  `authenticationOptions`, `verifyAuthentication`, `authenticate`, `listPasskeys`,
  `removePasskey`). Challenges are single-use and bound to the browser by a cookie. A passkey
  sign-in of a user with a confirmed authenticator still lands in a pending session.
- **App hooks, not forks.** Register handlers instead of patching the package: a
  `PasskeyHandler.resolveUser()` that returns `null` for an inactive user stops a disabled
  account signing in with a passkey, and the same pattern covers password reset and email
  verification. Register from the handler's constructor:
  `registry.registerHandler('passkey', this)`.
- **What it does not ship: a time-bound step-up.** `mfa: true` says "this session completed
  MFA", not "someone proved it in the last 10 minutes". Write `@RequireFreshProof()` and its
  guard as in the templates, but store `freshProofAt` in the session metadata
  (`SessionService.rotate(session, { metadata })`) after `MfaService.verifyTotp()` or a
  `PasskeyService.verifyAuthentication()` that returned `userVerified: true`. Check the
  installed version's declarations: the package is new and its surface moves.

## TOTP

`templates/src/modules/auth/mfa/totp.ts`.

- RFC 6238: **SHA-1, 6 digits, 30 second step**. Authenticator apps ignore other values, so
  they are not configurable. Accept **±1 step** for clock drift, no more.
- The secret is generated **server-side** (160 bits, base32) and shown **once**, as an
  `otpauth://` URI for a QR code the client renders. Never log it, never return it again.
- **Encrypted at rest** with `SecretBox` (AES-256-GCM): a database dump alone must not yield
  working authenticators. Keys come from `MFA_ENCRYPTION_KEYS`, newest first, validated at
  boot and **required outside development**. Encrypt with the first key, decrypt with any,
  and when `isCurrent()` is false after a successful verification, re-encrypt with the
  newest. Bind the ciphertext to the user id (the `context` argument) so a copied value
  fails. Name the column `totpSecret` so `StripCredentialsInterceptor` also catches it.
- **Replay protection.** Store the time step of the last accepted code per user
  (`totpLastStep`). `verifyTotp(code, secret, now, lastStep)` refuses any step at or below it.
  Persist the new step with a conditional update, so two parallel requests cannot both pass:

  ```ts
  const step = verifyTotp(dto.code, secret, Date.now(), row.totpLastStep);
  if (step === null) throw new UnauthorizedException('Invalid code');
  const { affected } = await this.mfa
    .createQueryBuilder()
    .update()
    .set({ totpLastStep: step })
    .where('user_id = :id AND (totp_last_step IS NULL OR totp_last_step < :step)', { id, step })
    .execute();
  if (!affected) throw new UnauthorizedException('Invalid code');
  ```

  Do the same on `confirm`: write the accepted step to `totpLastStep`, so the enrolment code
  cannot be replayed at `verify` in the same window.

- **Enrolment is two steps.** `enrol` stores the encrypted secret as *unconfirmed* and returns
  it. It counts only when `confirm` receives a valid first code, which proves the user's app
  has it. An unconfirmed secret never satisfies `verify`. Enrolling again while confirmed
  needs a fresh proof, and keeps the old factor until the new one is confirmed.
- **Provisioned and invited accounts** (a temporary password set by an admin) must enrol
  through a one-time invite or an email-verified link, not the password alone: otherwise the
  first holder of a leaked temporary password owns the factor. The enrolment email afterwards
  is an alert, not a control.
- Messages are the same for a wrong code, a replayed code and a locked account.

## Recovery codes

`templates/src/modules/auth/mfa/recovery-codes.ts`.

- About **10 codes**, 60 bits each from a CSPRNG, **shown once** at confirmation and on
  regeneration. Offer download or print; never email them.
- **Stored hashed** (SHA-256 is enough for 60 random bits; the file says why), never
  reversible, never in logs or audit summaries.
- **Single-use, consumed atomically:** `matchRecoveryCode()` finds the hash, then delete it
  with a statement whose affected-row count you check. Zero rows means it was spent in
  parallel: refuse.
- **Regenerating** replaces the whole batch and needs a fresh proof (TOTP or passkey).
- **Using one is an event:** audit it, email the user ("a recovery code was used to sign in"),
  and show the remaining count after sign-in so they regenerate before running out.
- A recovery code **finishes a sign-in** and nothing else: it never sets `freshProofAt`.

## Failed-code throttling

Six digits are brute-forceable without a limit. Both layers:

- **Per account:** count failures (TOTP and recovery together) in a window, say 5 per 15
  minutes, and refuse every code until it passes, even a correct one. Count the attempt
  *before* checking it, so a burst of parallel guesses can't outrun the counter. An attempt
  made while locked out is not counted, so the lockout ends on schedule.
- **Per IP:** `@StrictThrottle()` on `verify`, `confirm`, `recovery`, and on passkey
  verification.
- Audit each failure and the lockout itself; email the user on lockout.

## Step-up: fresh proof ("sudo mode")

Being signed in is not enough for the dangerous routes. `@RequireFreshProof()` asks for a
TOTP code or a user-verified passkey presented in the last `FRESH_PROOF_TTL` seconds (600 is a
good default).

- State lives in the token (or session): a `freshProofAt` claim, set by re-issuing the token
  when a code or passkey is accepted. The guard compares it with the clock.
- **Recovery codes never count.** The guard reads a timestamp that only TOTP and passkey
  verification can write.
- The guard runs **after** auth, MFA and permissions. A caller without the permission gets a
  plain 403, not a prompt.
- It answers **403 `{ errorCode: 'reauth_required' }`**. The client handles that one code
  globally: prompt for a code or passkey, call the step-up route, retry the original request.
  A failed proof is audited like any failed code.
- Put it on: changing or removing a second factor, regenerating recovery codes, adding or
  removing passkeys, changing roles or permissions, activating or deactivating users,
  resetting another user's second factor, bulk messaging, credential and data exports.
- The step-up route is not `@AllowPendingMfa()`: only a verified session can step up.

## Resetting someone else's second factor

For a user who lost both their authenticator and their recovery codes.

- A **dedicated permission** (`users:reset_mfa`), `@RequireFreshProof()`, and an `@Audit`.
- **The actor cannot target themselves**: a compromised admin session must not be able to
  strip its own factor, and self-service goes through the normal flow.
- It deletes the TOTP secret, **all recovery codes and all passkeys**, signs the user out
  **everywhere** (bump the token version or delete sessions), and **emails them**.
- On next sign-in the user is pending and forced to enrol again.
- The reset is only as strong as how the admin verified the person. Document that process.

## Passkeys (optional)

WebAuthn, with a maintained library, or `PasskeyService` from the auth package. No new
cryptography.

- **`rpId` is the frontend's hostname**, and `origin` values are exact scheme://host[:port].
  Both from config, validated at boot, like CORS.
- **`userVerification: 'required'`**, and check the verified flag on the assertion: a passkey
  that only proved presence is not a second factor.
- **Challenges are single-use**: consume atomically (`DELETE ... RETURNING`), expire in a
  minute or two, and bind to the browser with an `httpOnly` challenge cookie so a challenge
  fetched by one browser can't be answered by another.
- Check the **signature counter**, but **synced passkeys report 0 forever**. Accept only
  0 → 0. If either the stored or the new counter is non-zero, require new > stored: an equal
  non-zero counter is a replay or clone signal, as is a lower one.
- A passkey sign-in by a user with a confirmed TOTP **still lands in pending MFA**, unless
  gate 12 explicitly says a user-verified passkey satisfies it. Write that decision down.
- **Refusal reasons are logged and audited server-side, never returned.** The client gets one
  generic failure for an unknown credential, a bad signature, a wrong origin, a spent
  challenge and an inactive user alike. Anything more is an oracle.
- Fetching **options** is a different route from verifying. If the frontend uses autofill
  (conditional mediation), it calls options on every page load: give that route its own
  throttler bucket, or page loads spend the user's sign-in attempts.
- Adding and removing a passkey needs a fresh proof. Removing the last one while it is the
  only factor is refused.

## Audit and email

Record (`@Audit` or explicit calls), with actor, target and IP; never the code or secret:

| Event | Email the user |
|---|---|
| `mfa.enrolled` (secret issued), `mfa.confirmed` | yes |
| `mfa.verified`, `mfa.failed`, `mfa.locked` | lockout only |
| `mfa.recovery_used` | **yes** |
| `mfa.recovery_regenerated` | yes |
| `mfa.reset_by_admin` | **yes**, to the target |
| `passkey.added`, `passkey.removed` | yes |
| `passkey.refused` (reason in the summary) | no |
| `stepup.passed`, `stepup.failed` | no |

The email is the user's chance to notice an attacker who got past the first factor. Send it to
the address on record, not one from the request.

## Testing MFA

- **TOTP in tests:** read the stored secret (decrypt it with the test key) and compute the
  code with `generateCode(secret, Date.now())`. Never add a "test mode" that skips the check.
- **Same 30 seconds, two codes:** a second code in the same step is refused by replay
  protection. Clear `totpLastStep` between codes in one test, or advance the clock by a step.
- **Cover the guards:** a pending token gets 403 `mfa_required` on a normal route and 200 on
  an allow-listed one; a token with no `mfa` claim is pending; a stale `freshProofAt` gets
  403 `reauth_required`; a recovery-code sign-in does not satisfy a `@RequireFreshProof()`
  route.
- **Replay and concurrency:** the same code twice, and the same recovery code twice in
  parallel; exactly one succeeds.
- **Passkey e2e needs a software authenticator:** generate an ES256 key pair with
  `node:crypto`, build the attestation as CBOR with the `none` format, and sign assertions
  over `authenticatorData || SHA-256(clientDataJSON)`. Send `userHandle` in the assertion,
  as real browsers do. Cover a wrong origin, a spent challenge and a different browser
  (missing challenge cookie).
