import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

// OPTIONAL (decision gate 12): single-use codes for a user who has lost their authenticator.
//
// 12 characters from a 32-character alphabet is 60 bits from a CSPRNG. Hashing needs to hide
// the code if the table leaks; at 60 bits a plain SHA-256 does that, because there is nothing
// to guess the way there is with a human-chosen password. A slow password hash (scrypt,
// argon2) would only cost a CPU burst on every redemption. Do not use this for anything a
// person picks.

// A-Z and 2-9 without I and O: no 0/O or 1/I to misread when typing from paper.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 12;
export const RECOVERY_CODE_COUNT = 10;

const format = (raw: string): string => raw.match(/.{4}/g)!.join('-');

/** Plain codes for the user to save (shown once, never stored) and the hashes to store. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): {
  codes: string[];
  hashes: string[];
} {
  const codes = Array.from({ length: count }, () =>
    format(Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')),
  );
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

/**
 * Canonical form of what a user typed: upper case, spaces and hyphens removed. Returns null
 * when it cannot be a recovery code, so a mistyped TOTP never reaches the hash comparison.
 */
export function normaliseRecoveryCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[\s-]/g, '');
  if (raw.length !== CODE_LENGTH) return null;
  return [...raw].every((char) => ALPHABET.includes(char)) ? raw : null;
}

export function hashRecoveryCode(code: string): string {
  const raw = normaliseRecoveryCode(code);
  if (!raw) throw new Error('Not a recovery code');
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * Returns the stored hash that `input` matches, or null. Compares against every hash in
 * constant time and without stopping early. The caller must then delete that hash with an
 * atomic statement (`DELETE ... WHERE hash = :h`, or an array update with a row-count check)
 * and treat zero affected rows as a failure, so one code cannot be spent twice in parallel.
 */
export function matchRecoveryCode(input: string, storedHashes: readonly string[]): string | null {
  if (!normaliseRecoveryCode(input)) return null;
  const candidate = Buffer.from(hashRecoveryCode(input), 'hex');
  let match: string | null = null;
  for (const stored of storedHashes) {
    const buffer = Buffer.from(stored, 'hex');
    if (buffer.length === candidate.length && timingSafeEqual(buffer, candidate)) match = stored;
  }
  return match;
}
