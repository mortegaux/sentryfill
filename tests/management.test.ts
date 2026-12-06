import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryKVStore, IdbVaultEntryStore } from '../src/vault/storage';
import { VaultLockedError, VaultManager } from '../src/vault/vault';
import { SALT_KEY } from '../src/vault/types';

const FAST_ITERATIONS = 1_000;
const PASSPHRASE = 'test-passphrase-123';
const NEW_PASSPHRASE = 'rotated-passphrase-456';

let meta: MemoryKVStore;
let entries: IdbVaultEntryStore;
let vault: VaultManager;

beforeEach(() => {
  meta = new MemoryKVStore();
  entries = new IdbVaultEntryStore(new IDBFactory());
  vault = new VaultManager(meta, entries, { iterations: FAST_ITERATIONS });
});

async function seedVault(): Promise<void> {
  await vault.create(PASSPHRASE);
  await vault.setField('profile.personal.firstName', 'Ada');
  await vault.setField('profile.personal.lastName', 'Lovelace');
  await vault.setField('profile.medical.bloodType', 'O+');
}

describe('deleteField', () => {
  it('removes one field and leaves others untouched', async () => {
    await seedVault();
    await vault.deleteField('profile.personal.firstName');
    expect(await vault.getField('profile.personal.firstName')).toBeUndefined();
    expect(await vault.getField('profile.personal.lastName')).toBe('Lovelace');
    expect(await vault.listFieldKeys()).not.toContain('profile.personal.firstName');
  });

  it('requires an unlocked vault', async () => {
    await seedVault();
    vault.lock();
    await expect(vault.deleteField('profile.personal.firstName')).rejects.toThrow(
      VaultLockedError,
    );
  });

  it('deleting a missing key is a no-op', async () => {
    await seedVault();
    await expect(vault.deleteField('does.not.exist')).resolves.toBeUndefined();
  });
});

describe('changePassphrase', () => {
  it('returns false and keeps the vault working with the old passphrase', async () => {
    await seedVault();
    expect(await vault.changePassphrase('wrong-passphrase', NEW_PASSPHRASE)).toBe(false);
    vault.lock();
    expect(await vault.unlock(PASSPHRASE)).toBe(true);
    expect(await vault.getField('profile.personal.firstName')).toBe('Ada');
  });

  it('re-encrypts everything: new passphrase works, old one fails', async () => {
    await seedVault();
    expect(await vault.changePassphrase(PASSPHRASE, NEW_PASSPHRASE)).toBe(true);
    expect(await vault.getField('profile.personal.firstName')).toBe('Ada');
    vault.lock();
    expect(await vault.unlock(PASSPHRASE)).toBe(false);
    expect(await vault.unlock(NEW_PASSPHRASE)).toBe(true);
  });

  it('preserves all field values across rotation', async () => {
    await seedVault();
    await vault.changePassphrase(PASSPHRASE, NEW_PASSPHRASE);
    expect(await vault.getField('profile.personal.lastName')).toBe('Lovelace');
    expect(await vault.getField('profile.medical.bloodType')).toBe('O+');
    expect(await vault.listFieldKeys()).toHaveLength(3);
  });

  it('rotates the salt', async () => {
    await seedVault();
    const before = await meta.get<string>(SALT_KEY);
    await vault.changePassphrase(PASSPHRASE, NEW_PASSPHRASE);
    const after = await meta.get<string>(SALT_KEY);
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });

  it('never persists plaintext values', async () => {
    await seedVault();
    await vault.changePassphrase(PASSPHRASE, NEW_PASSPHRASE);
    const blobs = await entries.keys();
    for (const key of blobs) {
      const blob = await entries.get(key);
      const serialized = JSON.stringify(blob);
      expect(serialized).not.toContain('Ada');
      expect(serialized).not.toContain(NEW_PASSPHRASE);
    }
  });
});

describe('exportVault / importVault', () => {
  it('export contains no plaintext and no passphrase', async () => {
    await seedVault();
    const json = await vault.exportVault();
    expect(json).not.toContain('Ada');
    expect(json).not.toContain('Lovelace');
    expect(json).not.toContain(PASSPHRASE);
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe('sentryfill-vault');
    expect(parsed.version).toBe(1);
    expect(Object.keys(parsed.entries)).toHaveLength(3);
  });

  it('round-trips: export, wipe, import, unlock, values intact', async () => {
    await seedVault();
    const json = await vault.exportVault();
    await vault.wipe();
    expect(await vault.isInitialized()).toBe(false);
    await vault.importVault(json);
    expect(await vault.isInitialized()).toBe(true);
    // Import leaves the vault locked; the export's passphrase is required.
    expect(vault.isUnlocked).toBe(false);
    expect(await vault.unlock(PASSPHRASE)).toBe(true);
    expect(await vault.getField('profile.personal.firstName')).toBe('Ada');
    expect(await vault.getField('profile.medical.bloodType')).toBe('O+');
  });

  it('import replaces existing data', async () => {
    await seedVault();
    const json = await vault.exportVault();
    await vault.setField('extra.field', 'should disappear');
    await vault.importVault(json);
    expect(await vault.unlock(PASSPHRASE)).toBe(true);
    expect(await vault.hasField('extra.field')).toBe(false);
    expect(await vault.listFieldKeys()).toHaveLength(3);
  });

  it('rejects malformed exports', async () => {
    await seedVault();
    await expect(vault.importVault('not json')).rejects.toThrow(/not JSON/);
    await expect(vault.importVault('{"format":"other","version":1}')).rejects.toThrow(
      /Unsupported/,
    );
    await expect(
      vault.importVault('{"format":"sentryfill-vault","version":2}'),
    ).rejects.toThrow(/Unsupported/);
    await expect(
      vault.importVault('{"format":"sentryfill-vault","version":1}'),
    ).rejects.toThrow(/contents|metadata/);
  });

  it('rejects exports with malformed entries without touching the vault', async () => {
    await seedVault();
    const json = await vault.exportVault();
    const parsed = JSON.parse(json) as { entries: Record<string, unknown> };
    parsed.entries['bad.entry'] = { ciphertext: 42 };
    await expect(vault.importVault(JSON.stringify(parsed))).rejects.toThrow(/bad\.entry/);
    // Original vault data survived the rejected import.
    expect(await vault.unlock(PASSPHRASE)).toBe(true);
    expect(await vault.getField('profile.personal.firstName')).toBe('Ada');
  });

  it('export requires an unlocked vault', async () => {
    await seedVault();
    vault.lock();
    await expect(vault.exportVault()).rejects.toThrow(VaultLockedError);
  });
});
