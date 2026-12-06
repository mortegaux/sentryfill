import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryKVStore, IdbVaultEntryStore } from '../src/vault/storage';
import {
  VaultLockedError,
  VaultManager,
  VaultNotInitializedError,
} from '../src/vault/vault';
import { SALT_KEY, VERIFIER_KEY, META_KEY } from '../src/vault/types';

const FAST_ITERATIONS = 1_000;
const PASSPHRASE = 'test-passphrase-123';

let meta: MemoryKVStore;
let entries: IdbVaultEntryStore;
let vault: VaultManager;

beforeEach(() => {
  meta = new MemoryKVStore();
  entries = new IdbVaultEntryStore(new IDBFactory());
  vault = new VaultManager(meta, entries, { iterations: FAST_ITERATIONS });
});

describe('VaultManager lifecycle', () => {
  it('starts uninitialized', async () => {
    expect(await vault.isInitialized()).toBe(false);
    expect(vault.isUnlocked).toBe(false);
  });

  it('create() initializes and unlocks the vault', async () => {
    await vault.create(PASSPHRASE);
    expect(await vault.isInitialized()).toBe(true);
    expect(vault.isUnlocked).toBe(true);
  });

  it('create() refuses to overwrite an existing vault', async () => {
    await vault.create(PASSPHRASE);
    await expect(vault.create('another-pass')).rejects.toThrow(/already exists/);
  });

  it('create() stores no plaintext and no key material', async () => {
    await vault.create(PASSPHRASE);
    const salt = await meta.get<string>(SALT_KEY);
    const verifier = await meta.get<{ ciphertext: string }>(VERIFIER_KEY);
    const vaultMeta = await meta.get<{ createdAt: string }>(META_KEY);
    expect(salt).toBeDefined();
    expect(verifier?.ciphertext).not.toContain(PASSPHRASE);
    expect(JSON.stringify({ salt, verifier, vaultMeta })).not.toContain(PASSPHRASE);
  });

  it('unlock() succeeds with the right passphrase', async () => {
    await vault.create(PASSPHRASE);
    vault.lock();
    expect(vault.isUnlocked).toBe(false);
    expect(await vault.unlock(PASSPHRASE)).toBe(true);
    expect(vault.isUnlocked).toBe(true);
  });

  it('unlock() fails with a wrong passphrase', async () => {
    await vault.create(PASSPHRASE);
    vault.lock();
    expect(await vault.unlock('wrong-passphrase')).toBe(false);
    expect(vault.isUnlocked).toBe(false);
  });

  it('unlock() throws when no vault exists', async () => {
    await expect(vault.unlock(PASSPHRASE)).rejects.toBeInstanceOf(
      VaultNotInitializedError,
    );
  });

  it('a second manager can unlock with persisted state alone', async () => {
    await vault.create(PASSPHRASE);
    vault.lock();
    const fresh = new VaultManager(meta, entries, { iterations: FAST_ITERATIONS });
    expect(await fresh.unlock(PASSPHRASE)).toBe(true);
  });
});

describe('VaultManager fields', () => {
  it('round-trips field values', async () => {
    await vault.create(PASSPHRASE);
    await vault.setField('profile.personal.firstName', 'Maddy');
    expect(await vault.getField('profile.personal.firstName')).toBe('Maddy');
  });

  it('stores ciphertext at rest, never plaintext', async () => {
    await vault.create(PASSPHRASE);
    const secret = 'SuperSecretMedicalInfo-12345';
    await vault.setField('profile.medical.allergies', secret);
    const blob = await entries.get('profile.medical.allergies');
    expect(blob).toBeDefined();
    expect(blob?.ciphertext).not.toContain(secret);
    expect(blob?.iv).not.toContain(secret);
  });

  it('hasField() reflects existence', async () => {
    await vault.create(PASSPHRASE);
    await vault.setField('a', '1');
    expect(await vault.hasField('a')).toBe(true);
    expect(await vault.hasField('b')).toBe(false);
  });

  it('listFieldKeys() lists all stored keys', async () => {
    await vault.create(PASSPHRASE);
    await vault.setField('one', '1');
    await vault.setField('two', '2');
    expect((await vault.listFieldKeys()).sort()).toEqual(['one', 'two']);
  });

  it('getField() returns undefined for missing keys', async () => {
    await vault.create(PASSPHRASE);
    expect(await vault.getField('nope')).toBeUndefined();
  });

  it('field operations require an unlocked vault', async () => {
    await vault.create(PASSPHRASE);
    vault.lock();
    await expect(vault.setField('a', '1')).rejects.toBeInstanceOf(VaultLockedError);
    await expect(vault.getField('a')).rejects.toBeInstanceOf(VaultLockedError);
    await expect(vault.listFieldKeys()).rejects.toBeInstanceOf(VaultLockedError);
  });

  it('wipe() destroys everything', async () => {
    await vault.create(PASSPHRASE);
    await vault.setField('a', '1');
    await vault.wipe();
    expect(await vault.isInitialized()).toBe(false);
    expect(vault.isUnlocked).toBe(false);
    expect(await entries.get('a')).toBeUndefined();
    await expect(vault.unlock(PASSPHRASE)).rejects.toBeInstanceOf(
      VaultNotInitializedError,
    );
  });
});
