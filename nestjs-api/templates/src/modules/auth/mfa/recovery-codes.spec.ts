import {
  generateRecoveryCodes,
  hashRecoveryCode,
  matchRecoveryCode,
  normaliseRecoveryCode,
} from './recovery-codes';

describe('recovery codes', () => {
  it('generates ten distinct, readable codes and their hashes', () => {
    const { codes, hashes } = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/);
    expect(hashes).toHaveLength(10);
    for (const hash of hashes) expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes.join('')).not.toContain(codes[0].replace(/-/g, ''));
  });

  it('normalises case, spaces and hyphens, and rejects anything else', () => {
    expect(normaliseRecoveryCode(' abcd-efgh jkmn ')).toBe('ABCDEFGHJKMN');
    expect(normaliseRecoveryCode('ABCDEFGHJKMNP')).toBeNull();
    expect(normaliseRecoveryCode('ABCD-EFGH-JK0N')).toBeNull();
    expect(normaliseRecoveryCode('123456')).toBeNull();
    expect(() => hashRecoveryCode('123456')).toThrow('Not a recovery code');
  });

  it('matches however the user typed it, and returns the hash to delete', () => {
    const { codes, hashes } = generateRecoveryCodes();
    const typed = codes[3].toLowerCase().replace(/-/g, ' ');
    expect(matchRecoveryCode(typed, hashes)).toBe(hashes[3]);
  });

  it('does not match a code that was already spent or never issued', () => {
    const { codes, hashes } = generateRecoveryCodes();
    const spent = hashes[0];
    expect(matchRecoveryCode(codes[0], hashes.filter((hash) => hash !== spent))).toBeNull();
    expect(matchRecoveryCode(generateRecoveryCodes(1).codes[0], hashes)).toBeNull();
    expect(matchRecoveryCode('123456', hashes)).toBeNull();
  });
});
