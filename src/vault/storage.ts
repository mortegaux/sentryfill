/** Storage adapters: chrome.storage.local and IndexedDB backends. */

import type { EncryptedBlob } from './crypto';
import type { KVStore, VaultEntryStore } from './types';

/** chrome.storage.local backed KVStore. */
export class ChromeKVStore implements KVStore {
  async get<T>(key: string): Promise<T | undefined> {
    const result = await chrome.storage.local.get([key]);
    return result[key] as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await chrome.storage.local.set({ [key]: value });
  }

  async remove(key: string): Promise<void> {
    await chrome.storage.local.remove([key]);
  }
}

/** In-memory KVStore for tests and non-browser contexts. */
export class MemoryKVStore implements KVStore {
  private readonly data = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.data.get(key) as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }

  async remove(key: string): Promise<void> {
    this.data.delete(key);
  }
}

interface IdbEntryRecord {
  key: string;
  blob: EncryptedBlob;
}

/**
 * IndexedDB backed VaultEntryStore.
 * Pass a custom IDBFactory (e.g. fake-indexeddb) for tests.
 */
export class IdbVaultEntryStore implements VaultEntryStore {
  private static readonly DB_NAME = 'sentryfill-vault';
  private static readonly DB_VERSION = 1;
  private static readonly STORE = 'entries';

  private readonly factory: IDBFactory;

  constructor(factory: IDBFactory = indexedDB) {
    this.factory = factory;
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open(
        IdbVaultEntryStore.DB_NAME,
        IdbVaultEntryStore.DB_VERSION,
      );
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IdbVaultEntryStore.STORE)) {
          db.createObjectStore(IdbVaultEntryStore.STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async tx<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(IdbVaultEntryStore.STORE, mode);
        const request = run(transaction.objectStore(IdbVaultEntryStore.STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }

  put(key: string, blob: EncryptedBlob): Promise<void> {
    return this.tx('readwrite', (store) =>
      store.put({ key, blob } satisfies IdbEntryRecord),
    ).then(() => undefined);
  }

  async get(key: string): Promise<EncryptedBlob | undefined> {
    const record = await this.tx<IdbEntryRecord | undefined>(
      'readonly',
      (store) => store.get(key) as IDBRequest<IdbEntryRecord | undefined>,
    );
    return record?.blob;
  }

  delete(key: string): Promise<void> {
    return this.tx('readwrite', (store) => store.delete(key)).then(
      () => undefined,
    );
  }

  async keys(): Promise<string[]> {
    const all = await this.tx<IdbEntryRecord[]>(
      'readonly',
      (store) => store.getAll() as IDBRequest<IdbEntryRecord[]>,
    );
    return all.map((record) => record.key);
  }

  clear(): Promise<void> {
    return this.tx('readwrite', (store) => store.clear()).then(() => undefined);
  }
}
