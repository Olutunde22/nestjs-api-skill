import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// OPTIONAL (decision gate 12): authenticated encryption for secrets that must be read back,
// such as a TOTP secret. Anything that is only ever compared (passwords, recovery codes) is
// hashed instead; see references/mfa.md.
//
// Ciphertext format: v1.<keyId>.<iv>.<tag>.<data>, each part base64url. The version lets the
// format change later; keyId says which key sealed it without trying them all.

const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

const keyIdOf = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 8);

/**
 * Parses a comma-separated list of base64 keys, newest first, each exactly 32 bytes.
 * Throws with a message safe to show at boot. Never echoes a key.
 */
export function parseKeyList(raw: string): Buffer[] {
  const keys = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part, index) => {
      const key = Buffer.from(part, 'base64');
      if (key.length !== KEY_BYTES) {
        throw new Error(`Encryption key #${index + 1} must be ${KEY_BYTES} bytes, base64-encoded`);
      }
      return key;
    });
  if (keys.length === 0) {
    throw new Error('At least one encryption key is required');
  }
  if (new Set(keys.map(keyIdOf)).size !== keys.length) {
    throw new Error('Encryption keys must be distinct');
  }
  return keys;
}

export class SecretBox {
  private readonly keys: Buffer[];

  /** `keys` is newest first: the first key encrypts, every key can decrypt. */
  constructor(rawKeys: string) {
    this.keys = parseKeyList(rawKeys);
  }

  /**
   * `context` is authenticated but not stored (use the owning row's id): a ciphertext copied
   * to another row then fails to decrypt instead of being accepted.
   */
  encrypt(plaintext: string, context = ''): string {
    const key = this.keys[0];
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return [VERSION, keyIdOf(key), ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.');
  }

  /** Throws if the payload is malformed, was sealed by an unknown key, or was tampered with. */
  decrypt(payload: string, context = ''): string {
    const [version, keyId, iv, tag, data] = payload.split('.');
    if (version !== VERSION || !keyId || !iv || !tag || data === undefined) {
      throw new Error('Unrecognised ciphertext');
    }
    const key = this.keys.find((candidate) => keyIdOf(candidate) === keyId);
    if (!key) {
      throw new Error('Ciphertext was sealed by an unknown key');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  /** False when the payload was sealed by an older key: re-encrypt it after a successful use. */
  isCurrent(payload: string): boolean {
    return payload.split('.')[1] === keyIdOf(this.keys[0]);
  }
}
