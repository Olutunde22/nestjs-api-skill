import { randomBytes } from 'node:crypto';
import { parseKeyList, SecretBox } from './secret-box';

const newKey = () => randomBytes(32).toString('base64');

describe('SecretBox', () => {
  it('round-trips and never repeats a ciphertext', () => {
    const box = new SecretBox(newKey());
    const a = box.encrypt('JBSWY3DPEHPK3PXP', 'user-1');
    const b = box.encrypt('JBSWY3DPEHPK3PXP', 'user-1');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.decrypt(a, 'user-1')).toBe('JBSWY3DPEHPK3PXP');
  });

  it('refuses a ciphertext moved to another row', () => {
    const box = new SecretBox(newKey());
    const sealed = box.encrypt('secret', 'user-1');
    expect(() => box.decrypt(sealed, 'user-2')).toThrow();
  });

  it('refuses a tampered ciphertext', () => {
    const box = new SecretBox(newKey());
    const parts = box.encrypt('secret').split('.');
    parts[4] = Buffer.from('forged-bytes').toString('base64url');
    expect(() => box.decrypt(parts.join('.'))).toThrow();
    expect(() => box.decrypt('not-a-ciphertext')).toThrow('Unrecognised ciphertext');
  });

  it('rotates: old keys still decrypt, new writes use the newest', () => {
    const oldKey = newKey();
    const sealedByOld = new SecretBox(oldKey).encrypt('secret', 'user-1');

    const rotated = new SecretBox(`${newKey()},${oldKey}`);
    expect(rotated.decrypt(sealedByOld, 'user-1')).toBe('secret');
    expect(rotated.isCurrent(sealedByOld)).toBe(false);

    const resealed = rotated.encrypt(rotated.decrypt(sealedByOld, 'user-1'), 'user-1');
    expect(rotated.isCurrent(resealed)).toBe(true);
    expect(() => new SecretBox(newKey()).decrypt(resealed, 'user-1')).toThrow('unknown key');
  });

  it('validates the key list without echoing a key', () => {
    expect(() => parseKeyList('')).toThrow('At least one');
    expect(() => parseKeyList('c2hvcnQ=')).toThrow('#1 must be 32 bytes');
    const key = newKey();
    expect(() => parseKeyList(`${key},${key}`)).toThrow('distinct');
    try {
      parseKeyList('c2hvcnQ=');
    } catch (err) {
      expect((err as Error).message).not.toContain('c2hvcnQ=');
    }
    expect(parseKeyList(` ${newKey()} , ${newKey()} `)).toHaveLength(2);
  });
});
