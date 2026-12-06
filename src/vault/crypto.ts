/**
 * Vault cryptography primitives.
 *
 * Design:
 * - Master key derived from passphrase via PBKDF2-HMAC-SHA256 (OWASP 2023
 *   recommendation: 600,000 iterations, 128-bit salt).
 * - Payload encryption: AES-256-GCM with a fresh 96-bit IV per encryption.
 * - The derived CryptoKey is non-extractable and never leaves memory.
 * - Passphrase verification uses a constant known-plaintext ("verifier")
 *   encrypted with the derived key; no key material is ever stored.
 */

export const KDF_ITERATIONS = 600_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;
export const KEY_BITS = 256;

const VERIFIER_PLAINTEXT = 'sentryfill:v1:verify';

/** Base64-encoded AES-256-GCM ciphertext with its IV. */
export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Derive a non-extractable AES-256-GCM key from a passphrase and salt. */
export async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = KDF_ITERATIONS,
): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    keyMaterial,
    KEY_BITS,
  );
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Encrypt a string with AES-256-GCM. Throws if the key lacks encrypt usage. */
export async function encryptString(
  key: CryptoKey,
  plaintext: string,
): Promise<EncryptedBlob> {
  const iv = randomBytes(IV_BYTES);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { ciphertext: toBase64(new Uint8Array(ciphertext)), iv: toBase64(iv) };
}

/**
 * Decrypt an EncryptedBlob. Throws on wrong key or tampered data
 * (GCM authentication failure).
 */
export async function decryptString(
  key: CryptoKey,
  blob: EncryptedBlob,
): Promise<string> {
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(blob.iv) as BufferSource },
    key,
    fromBase64(blob.ciphertext) as BufferSource,
  );
  return new TextDecoder().decode(plaintext);
}

/** Encrypt the known verifier plaintext; used to check a passphrase on unlock. */
export function createVerifier(key: CryptoKey): Promise<EncryptedBlob> {
  return encryptString(key, VERIFIER_PLAINTEXT);
}

/** Resolve to true iff `blob` decrypts to the known verifier plaintext. */
export async function verifyPassphrase(
  key: CryptoKey,
  blob: EncryptedBlob,
): Promise<boolean> {
  try {
    return (await decryptString(key, blob)) === VERIFIER_PLAINTEXT;
  } catch {
    return false;
  }
}
