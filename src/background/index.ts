/**
 * MV3 service worker: owns the in-memory VaultManager so the unlocked
 * key survives popup open/close within a session. The worker may be
 * terminated by Chrome at any time; losing the key just means re-unlock.
 */

import { VaultManager } from '../vault/vault';
import { ChromeKVStore, IdbVaultEntryStore } from '../vault/storage';
import { sentryfillScanPage } from '../content/scan';
import { mapFields } from '../ai/mapping';
import {
  AI_SETTINGS_FIELD,
  maskSettings,
  parseSettings,
  serializeSettings,
} from '../ai/settings';
import { DEFAULT_MODELS, isProviderId, type MappableField } from '../ai/types';

const vault = new VaultManager(new ChromeKVStore(), new IdbVaultEntryStore());

export interface VaultStateMessage {
  type: 'vault:state';
}
export interface VaultCreateMessage {
  type: 'vault:create';
  passphrase: string;
}
export interface VaultUnlockMessage {
  type: 'vault:unlock';
  passphrase: string;
}
export interface VaultLockMessage {
  type: 'vault:lock';
}
export interface VaultFieldsMessage {
  type: 'vault:fields';
}
export interface VaultSetFieldMessage {
  type: 'vault:setField';
  fieldKey: string;
  value: string;
}
export interface ScanPageMessage {
  type: 'scan:page';
}
export interface AiSettingsGetMessage {
  type: 'ai:settings:get';
}
export interface AiSettingsSetMessage {
  type: 'ai:settings:set';
  provider: string;
  apiKey: string;
  model: string;
}
export interface AiMapMessage {
  type: 'ai:map';
  fields: MappableField[];
}

export type VaultRequest =
  | VaultStateMessage
  | VaultCreateMessage
  | VaultUnlockMessage
  | VaultLockMessage
  | VaultFieldsMessage
  | VaultSetFieldMessage
  | ScanPageMessage
  | AiSettingsGetMessage
  | AiSettingsSetMessage
  | AiMapMessage;

export interface VaultResponse {
  ok: boolean;
  error?: string;
  data?: unknown;
}

async function handle(request: VaultRequest): Promise<VaultResponse> {
  switch (request.type) {
    case 'vault:state': {
      const [initialized, unlocked] = await Promise.all([
        vault.isInitialized(),
        Promise.resolve(vault.isUnlocked),
      ]);
      return { ok: true, data: { initialized, unlocked } };
    }
    case 'vault:create': {
      if (request.passphrase.length < 8) {
        return { ok: false, error: 'Passphrase must be at least 8 characters' };
      }
      await vault.create(request.passphrase);
      return { ok: true };
    }
    case 'vault:unlock': {
      const unlocked = await vault.unlock(request.passphrase);
      return unlocked ? { ok: true } : { ok: false, error: 'Incorrect passphrase' };
    }
    case 'vault:lock': {
      vault.lock();
      return { ok: true };
    }
    case 'vault:fields': {
      const keys = await vault.listFieldKeys();
      return { ok: true, data: { keys } };
    }
    case 'vault:setField': {
      await vault.setField(request.fieldKey, request.value);
      return { ok: true };
    }
    case 'scan:page': {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) {
        return { ok: false, error: 'No active tab to scan' };
      }
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: sentryfillScanPage,
      });
      const fields = results[0]?.result ?? [];
      return { ok: true, data: { fields } };
    }
    case 'ai:settings:get': {
      if (!vault.isUnlocked) {
        return { ok: true, data: maskSettings(null) };
      }
      const raw = await vault.getField(AI_SETTINGS_FIELD);
      return { ok: true, data: maskSettings(raw === undefined ? null : parseSettings(raw)) };
    }
    case 'ai:settings:set': {
      if (!vault.isUnlocked) {
        return { ok: false, error: 'Unlock the vault before saving AI settings' };
      }
      if (!isProviderId(request.provider)) {
        return { ok: false, error: `Unknown provider: ${request.provider}` };
      }
      if (request.apiKey.trim() === '') {
        return { ok: false, error: 'API key is required' };
      }
      const model = request.model.trim() === ''
        ? DEFAULT_MODELS[request.provider]
        : request.model.trim();
      await vault.setField(
        AI_SETTINGS_FIELD,
        serializeSettings({ provider: request.provider, apiKey: request.apiKey.trim(), model }),
      );
      return { ok: true };
    }
    case 'ai:map': {
      if (!vault.isUnlocked) {
        return { ok: false, error: 'Unlock the vault to map form fields' };
      }
      const raw = await vault.getField(AI_SETTINGS_FIELD);
      const settings = raw === undefined ? null : parseSettings(raw);
      if (settings === null) {
        return { ok: false, error: 'Configure AI settings first (provider + API key)' };
      }
      const mappings = await mapFields(settings, request.fields);
      // Annotate which mapped keys already hold a vault value.
      for (const mapping of mappings) {
        if (mapping.vaultKey !== null) {
          mapping.hasValue = await vault.hasField(mapping.vaultKey);
        }
      }
      return { ok: true, data: { mappings } };
    }
  }
}

chrome.runtime.onMessage.addListener(
  (
    message: unknown,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: VaultResponse) => void,
  ) => {
    handle(message as VaultRequest)
      .then(sendResponse)
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    // Keep the message channel open for the async response.
    return true;
  },
);
