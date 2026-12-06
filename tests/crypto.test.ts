import { describe, expect, it } from 'vitest';
import {
  createVerifier,
  decryptString,
  deriveKey,
  encryptString,
  fromBase64,
  randomBytes,
  toBase64,
  verifyPassphrase,
} from '../src/vault/crypto';

const FAST_ITERATIONS = 1_000;

async function makeKey(passphrase = 'correct horse battery staple') {
  return deriveKey(passphrase, randomBytes(16), FAST_ITERATIONS);
}

describe('base64 helpers', () => {
  it('round-trips arbitrary bytes', () => {
    const bytes = randomBytes(64);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it('handles all byte values including 0x00 and 0xff', () => {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = i;
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

describe('deriveKey', () => {
  it('is deterministic for the same passphrase and salt', async () => {
    const salt = randomBytes(16);
    const keyA = await deriveKey('passphrase', salt, FAST_ITERATIONS);
    const keyB = await deriveKey('passphrase', salt, FAST_ITERATIONS);
    // Keys are non-extractable, so compare via encryption round-trip.
    const blob = await encryptString(keyA, 'shared-secret');
    expect(await decryptString(keyB, blob)).toBe('shared-secret');
  });

  it('produces different keys for different salts', async () => {
    const keyA = await deriveKey('same-pass', randomBytes(16), FAST_ITERATIONS);
    const keyB = await deriveKey('same-pass', randomBytes(16), FAST_ITERATIONS);
    const blob = await encryptString(keyA, 'secret');
    await expect(decryptString(keyB, blob)).rejects.toThrow();
  });

  it('produces different keys for different passphrases', async () => {
    const salt = randomBytes(16);
    const keyA = await deriveKey('pass-one', salt, FAST_ITERATIONS);
    const keyB = await deriveKey('pass-two', salt, FAST_ITERATIONS);
    const blob = await encryptString(keyA, 'secret');
    await expect(decryptString(keyB, blob)).rejects.toThrow();
  });
});

describe('encryptString / decryptString', () => {
  it('round-trips text including unicode', async () => {
    const key = await makeKey();
    const plaintext = 'Dr. Ólafur Müller ñ 1234 Main St, Apt 5B';
    const blob = await encryptString(key, plaintext);
    expect(await decryptString(key, blob)).toBe(plaintext);
  });

  it('round-trips the empty string', async () => {
    const key = await makeKey();
    const blob = await encryptString(key, '');
    expect(await decryptString(key, blob)).toBe('');
  });

  it('uses a fresh IV per encryption (no ciphertext reuse)', async () => {
    const key = await makeKey();
    const a = await encryptString(key, 'same');
    const b = await encryptString(key, 'same');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('rejects decryption with the wrong key', async () => {
    const blob = await encryptString(await makeKey('right'), 'secret');
    const wrongKey = await makeKey('wrong');
    await expect(decryptString(wrongKey, blob)).rejects.toThrow();
  });

  it('detects ciphertext tampering (GCM auth)', async () => {
    const key = await makeKey();
    const blob = await encryptString(key, 'secret');
    const raw = fromBase64(blob.ciphertext);
    raw[0] = (raw[0] ?? 0) ^ 0xff; // flip bits
    const tampered = { ciphertext: toBase64(raw), iv: blob.iv };
    await expect(decryptString(key, tampered)).rejects.toThrow();
  });

  it('detects IV tampering (GCM auth)', async () => {
    const key = await makeKey();
    const blob = await encryptString(key, 'secret');
    const tampered = { ciphertext: blob.ciphertext, iv: toBase64(randomBytes(12)) };
    await expect(decryptString(key, tampered)).rejects.toThrow();
  });
});

describe('verifier', () => {
  it('verifies the correct passphrase', async () => {
    const key = await makeKey('open-sesame');
    const verifier = await createVerifier(key);
    expect(await verifyPassphrase(key, verifier)).toBe(true);
  });

  it('rejects a wrong passphrase key', async () => {
    const verifier = await createVerifier(await makeKey('open-sesame'));
    const wrong = await makeKey('wrong-sesame');
    expect(await verifyPassphrase(wrong, verifier)).toBe(false);
  });

  it('rejects a tampered verifier', async () => {
    const key = await makeKey('open-sesame');
    const verifier = await createVerifier(key);
    const raw = fromBase64(verifier.ciphertext);
    raw[0] = (raw[0] ?? 0) ^ 0x01;
    expect(
      await verifyPassphrase(key, { ciphertext: toBase64(raw), iv: verifier.iv }),
    ).toBe(false);
  });
});
