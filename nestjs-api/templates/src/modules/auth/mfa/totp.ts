import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// OPTIONAL (decision gate 12): time-based one-time passwords, RFC 6238. SHA-1, 6 digits and
// a 30 second step are what every authenticator app supports; other values are silently
// ignored by many of them, so they are fixed here rather than configurable.

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
// Accept the previous and next step as well as the current one, to absorb clock drift.
const WINDOW = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error('Invalid base32 secret');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret, base32, 160 bits (the RFC 4226 recommendation). Show it once. */
export const generateSecret = (): string => base32Encode(randomBytes(20));

/** The URI an authenticator app reads from a QR code. Render the QR on the client. */
export function otpauthUri(params: { issuer: string; account: string; secret: string }): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.account)}`;
  // encodeURIComponent, not URLSearchParams: a space must be %20, which every app parses,
  // not '+', which some read literally.
  const query = Object.entries({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  })
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return `otpauth://totp/${label}?${query}`;
}

export const timeStep = (nowMs: number): number =>
  Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);

/** RFC 4226 HOTP over an explicit counter. `digits` exists for the RFC 6238 test vectors. */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', secret).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** The code an authenticator shows at `nowMs`. Used by tests and nothing else. */
export const generateCode = (secret: string, nowMs: number): string =>
  hotp(base32Decode(secret), timeStep(nowMs));

const safeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Returns the time step the code belongs to, or null.
 *
 * LOAD-BEARING: `lastUsedStep` is the step of the last code accepted for this account. Refuse
 * any step at or below it. Without that, a code seen over a shoulder or in a log is valid
 * again for up to 90 seconds. Persist the returned step with a conditional update
 * (`WHERE totp_last_step < :step`) so two parallel requests cannot both succeed.
 */
export function verifyTotp(
  code: string,
  secret: string,
  nowMs: number,
  lastUsedStep?: number | null,
): number | null {
  const submitted = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(submitted)) return null;

  const key = base32Decode(secret);
  const current = timeStep(nowMs);
  let accepted: number | null = null;

  // Check every step in the window without stopping at the first match, so timing doesn't
  // say which step matched.
  for (let step = current - WINDOW; step <= current + WINDOW; step++) {
    const matches = safeEqual(submitted, hotp(key, step));
    if (matches && accepted === null && (lastUsedStep == null || step > lastUsedStep)) {
      accepted = step;
    }
  }
  return accepted;
}
