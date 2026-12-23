import {
  base32Decode,
  base32Encode,
  generateCode,
  generateSecret,
  hotp,
  otpauthUri,
  timeStep,
  verifyTotp,
} from './totp';

// RFC 6238 appendix B, SHA-1, 8 digits, secret "12345678901234567890".
const RFC_SECRET = Buffer.from('12345678901234567890');
const RFC_VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('totp', () => {
  it.each(RFC_VECTORS)('matches the RFC 6238 vector at t=%i', (seconds, expected) => {
    expect(hotp(RFC_SECRET, timeStep(seconds * 1000), 8)).toBe(expected);
  });

  it('round-trips base32 and generates a 160-bit secret', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode('mzxw 6ytb-oi==').toString()).toBe('foobar');
    expect(() => base32Decode('1!')).toThrow('Invalid base32');
    const secret = generateSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateSecret()).not.toBe(secret);
  });

  it('builds an otpauth URI an authenticator app accepts', () => {
    const uri = otpauthUri({ issuer: 'Things API', account: 'ada@example.com', secret: 'JBSWY3DPEHPK3PXP' });
    expect(uri).toBe(
      'otpauth://totp/Things%20API:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Things%20API&algorithm=SHA1&digits=6&period=30',
    );
  });

  describe('verifyTotp', () => {
    const secret = base32Encode(RFC_SECRET);
    const now = 1_700_000_010_000;
    const step = timeStep(now);

    it('accepts the current step and returns it', () => {
      expect(verifyTotp(generateCode(secret, now), secret, now)).toBe(step);
    });

    it('accepts one step either side and no more', () => {
      expect(verifyTotp(generateCode(secret, now - 30_000), secret, now)).toBe(step - 1);
      expect(verifyTotp(generateCode(secret, now + 30_000), secret, now)).toBe(step + 1);
      expect(verifyTotp(generateCode(secret, now - 60_000), secret, now)).toBeNull();
      expect(verifyTotp(generateCode(secret, now + 60_000), secret, now)).toBeNull();
    });

    it('refuses a replay of the step that was already used, and anything older', () => {
      const code = generateCode(secret, now);
      expect(verifyTotp(code, secret, now, step - 1)).toBe(step);
      expect(verifyTotp(code, secret, now, step)).toBeNull();
      expect(verifyTotp(generateCode(secret, now - 30_000), secret, now, step)).toBeNull();
    });

    it('refuses malformed and wrong codes', () => {
      const wrong = String((Number(generateCode(secret, now)) + 1) % 1_000_000).padStart(6, '0');
      expect(verifyTotp(wrong, secret, now)).toBeNull();
      for (const bad of ['', '12345', '1234567', 'abcdef', '12 34']) {
        expect(verifyTotp(bad, secret, now)).toBeNull();
      }
    });

    it('ignores spaces typed into the code', () => {
      const code = generateCode(secret, now);
      expect(verifyTotp(`${code.slice(0, 3)} ${code.slice(3)}`, secret, now)).toBe(step);
    });
  });
});
