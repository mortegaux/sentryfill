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

  /** Delete a single field. Other fields are untouched. */
  async deleteField(fieldKey: string): Promise<void> {
    this.requireKey();
    await this.entries.delete(fieldKey);
  }

  /**
   * Re-encrypt every entry under a new passphrase (fresh salt).
   * Resolves false when the current passphrase is wrong. On success the
   * vault stays unlocked under the new key. Note: re-encryption is not
   * atomic across the two stores; an interruption mid-way could leave a
   * mixed state - restore from an export in that case.
   */
  async changePassphrase(current: string, next: string): Promise<boolean> {
    if (!(await this.unlock(current))) return false;
    const oldKey = this.requireKey();
    const plaintexts: Array<[string, string]> = [];
    for (const fieldKey of await this.entries.keys()) {
      const blob = await this.entries.get(fieldKey);
      if (blob !== undefined) {
        plaintexts.push([fieldKey, await decryptString(oldKey, blob)]);
      }
    }
    const salt = randomBytes(SALT_BYTES);
    const newKey = await deriveKey(next, salt, this.iterations);
    const verifier = await createVerifier(newKey);
    for (const [fieldKey, value] of plaintexts) {
      await this.entries.put(fieldKey, await encryptString(newKey, value));
    }
    await this.meta.set(SALT_KEY, toBase64(salt));
    await this.meta.set(VERIFIER_KEY, verifier);
    this.key = newKey;
    return true;
  }

  /**
   * Export the whole vault as ciphertext-only JSON. The result contains no
   * plaintext and no key material; restoring it requires the original
   * passphrase (zero-knowledge is preserved).
   */
  async exportVault(): Promise<string> {
    this.requireKey();
    const [vaultMeta, saltB64, verifier] = await Promise.all([
      this.meta.get<VaultMeta>(META_KEY),
      this.meta.get<string>(SALT_KEY),
      this.meta.get<EncryptedBlob>(VERIFIER_KEY),
    ]);
    if (vaultMeta === undefined || saltB64 === undefined || verifier === undefined) {
      throw new VaultNotInitializedError();
    }
    const entries: Record<string, EncryptedBlob> = {};
    for (const fieldKey of await this.entries.keys()) {
      const blob = await this.entries.get(fieldKey);
      if (blob !== undefined) entries[fieldKey] = blob;
    }
    const exportData: VaultExport = {
      format: 'sentryfill-vault',
      version: 1,
      exportedAt: new Date().toISOString(),
      meta: vaultMeta,
      salt: saltB64,
      verifier,
      entries,
    };
    return JSON.stringify(exportData);
  }

  /**
   * Restore a vault from exportVault() output, replacing any existing data.
   * The restored vault stays LOCKED: the caller must unlock it with the
   * passphrase that protected the export.
   */
  async importVault(json: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error('Invalid vault export: not JSON');
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Invalid vault export');
    }
    const data = parsed as Partial<VaultExport>;
    if (data.format !== 'sentryfill-vault' || data.version !== 1) {
      throw new Error('Unsupported vault export format');
    }
    if (
      typeof data.salt !== 'string' ||
      data.verifier === undefined ||
      data.meta === undefined ||
      typeof data.entries !== 'object' ||
      data.entries === null
    ) {
      throw new Error('Invalid vault export contents');
    }
    const meta = data.meta as Partial<VaultMeta>;
    if (
      meta.kdf?.name !== 'PBKDF2' ||
      typeof meta.kdf.iterations !== 'number' ||
      meta.kdf.iterations <= 0
    ) {
      throw new Error('Invalid vault export metadata');
    }
    for (const [fieldKey, blob] of Object.entries(data.entries)) {
      if (
        typeof blob !== 'object' || blob === null ||
        typeof blob.ciphertext !== 'string' ||
        typeof blob.iv !== 'string'
      ) {
        throw new Error(`Invalid entry in export: ${fieldKey}`);
      }
    }
    await this.wipe();
    await this.meta.set(META_KEY, data.meta);
    await this.meta.set(SALT_KEY, data.salt);
    await this.meta.set(VERIFIER_KEY, data.verifier);
    for (const [fieldKey, blob] of Object.entries(data.entries)) {
      await this.entries.put(fieldKey, blob);
    }
  }
}

/** Ciphertext-only vault backup produced by exportVault(). */
export interface VaultExport {
  format: 'sentryfill-vault';
  version: 1;
  exportedAt: string;
  meta: VaultMeta;
  salt: string;
  verifier: EncryptedBlob;
  entries: Record<string, EncryptedBlob>;
}
