/** Vault data model and storage contracts. */

import type { EncryptedBlob } from './crypto';

/** KDF parameters persisted alongside the salt so future upgrades can rotate. */
export interface KdfParams {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  saltBytes: number;
}

/** Metadata persisted in chrome.storage.local (no secret material). */
export interface VaultMeta {
  version: 1;
  createdAt: string;
  kdf: KdfParams;
}

/**
 * Generic key/value persistence (chrome.storage.local in the extension,
 * in-memory in tests). Values must be JSON-serializable.
 */
export interface KVStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

/**
 * Encrypted vault entry persistence (IndexedDB in the extension).
 * Keys are field paths like "profile.personal.firstName"; values are
 * opaque ciphertext blobs.
 */
export interface VaultEntryStore {
  put(key: string, blob: EncryptedBlob): Promise<void>;
  get(key: string): Promise<EncryptedBlob | undefined>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

export const META_KEY = 'vault:meta';
export const SALT_KEY = 'vault:salt';
export const VERIFIER_KEY = 'vault:verifier';
