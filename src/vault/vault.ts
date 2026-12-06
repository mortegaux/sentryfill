/**
 * VaultManager: vault lifecycle (create / unlock / lock / wipe) and
 * encrypted field access. Holds the derived key in memory only while
 * unlocked; the key is non-extractable and never persisted.
 */

import {
  KDF_ITERATIONS,
  SALT_BYTES,
  createVerifier,
  deriveKey,
  encryptString,
  decryptString,
  randomBytes,
  toBase64,
  fromBase64,
  verifyPassphrase,
  type EncryptedBlob,
} from './crypto';
import {
  META_KEY,
  SALT_KEY,
  VERIFIER_KEY,
  type KVStore,
  type VaultEntryStore,
  type VaultMeta,
} from './types';

export class VaultNotInitializedError extends Error {
  constructor() {
    super('Vault has not been created yet');
    this.name = 'VaultNotInitializedError';
  }
}

export class VaultLockedError extends Error {
  constructor() {
    super('Vault is locked');
    this.name = 'VaultLockedError';
  }
}

export interface VaultManagerOptions {
  /** Override for tests; production uses KDF_ITERATIONS. */
  iterations?: number;
}

export class VaultManager {
  private key: CryptoKey | null = null;
  private readonly meta: KVStore;
  private readonly entries: VaultEntryStore;
  private readonly iterations: number;

  constructor(meta: KVStore, entries: VaultEntryStore, options?: VaultManagerOptions) {
    this.meta = meta;
    this.entries = entries;
    this.iterations = options?.iterations ?? KDF_ITERATIONS;
  }

  get isUnlocked(): boolean {
    return this.key !== null;
  }

  async isInitialized(): Promise<boolean> {
    const [salt, verifier] = await Promise.all([
      this.meta.get<string>(SALT_KEY),
      this.meta.get<EncryptedBlob>(VERIFIER_KEY),
    ]);
    return salt !== undefined && verifier !== undefined;
  }

  /** Create a fresh vault. Refuses to overwrite an existing one. */
  async create(passphrase: string): Promise<void> {
    if (await this.isInitialized()) {
      throw new Error('Vault already exists; use wipe() to reset');
    }
    const salt = randomBytes(SALT_BYTES);
    const key = await deriveKey(passphrase, salt, this.iterations);
    const verifier = await createVerifier(key);
    const vaultMeta: VaultMeta = {
      version: 1,
      createdAt: new Date().toISOString(),
      kdf: {
        name: 'PBKDF2',
        hash: 'SHA-256',
        iterations: this.iterations,
        saltBytes: SALT_BYTES,
      },
    };
    await this.meta.set(META_KEY, vaultMeta);
    await this.meta.set(SALT_KEY, toBase64(salt));
    await this.meta.set(VERIFIER_KEY, verifier);
    this.key = key;
  }

  /** Unlock with a passphrase. Resolves false on wrong passphrase. */
  async unlock(passphrase: string): Promise<boolean> {
    const [saltB64, verifier, vaultMeta] = await Promise.all([
      this.meta.get<string>(SALT_KEY),
      this.meta.get<EncryptedBlob>(VERIFIER_KEY),
      this.meta.get<VaultMeta>(META_KEY),
    ]);
    if (saltB64 === undefined || verifier === undefined || vaultMeta === undefined) {
      throw new VaultNotInitializedError();
    }
    const key = await deriveKey(passphrase, fromBase64(saltB64), vaultMeta.kdf.iterations);
    if (!(await verifyPassphrase(key, verifier))) {
      return false;
    }
    this.key = key;
    return true;
  }

  lock(): void {
    this.key = null;
  }

  private requireKey(): CryptoKey {
    if (this.key === null) throw new VaultLockedError();
    return this.key;
  }

  async setField(fieldKey: string, value: string): Promise<void> {
    const key = this.requireKey();
    await this.entries.put(fieldKey, await encryptString(key, value));
  }

  async getField(fieldKey: string): Promise<string | undefined> {
    const key = this.requireKey();
    const blob = await this.entries.get(fieldKey);
    if (blob === undefined) return undefined;
    return decryptString(key, blob);
  }

  async hasField(fieldKey: string): Promise<boolean> {
    return (await this.entries.get(fieldKey)) !== undefined;
  }

  async listFieldKeys(): Promise<string[]> {
    this.requireKey();
    return this.entries.keys();
  }

  /** Permanently destroy all vault data (metadata + entries). */
  async wipe(): Promise<void> {
    this.key = null;
    await Promise.all([
      this.meta.remove(META_KEY),
      this.meta.remove(SALT_KEY),
      this.meta.remove(VERIFIER_KEY),
      this.entries.clear(),
    ]);
  }
}
