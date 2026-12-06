/**
 * MV3 service worker: owns the in-memory VaultManager so the unlocked
 * key survives popup open/close within a session. The worker may be
 * terminated by Chrome at any time; losing the key just means re-unlock.
 */

import { VaultManager } from '../vault/vault';
import { ChromeKVStore, IdbVaultEntryStore } from '../vault/storage';
import { sentryfillPageAction, type FillRequest } from '../content/scan';
import { mapFields, isValidVaultKey } from '../ai/mapping';
import {
  AI_SETTINGS_FIELD,
  maskSettings,
  parseSettings,
  serializeSettings,
} from '../ai/settings';
import {
  DEFAULT_MODELS,
  isProviderId,
  type FieldMapping,
  type MappableField,
} from '../ai/types';
import {
  MAX_BATCH,
  MAX_EXPORT_BYTES,
  MAX_ID_CHARS,
  MAX_KEY_CHARS,
  MAX_PASSPHRASE_CHARS,
  MAX_VALUE_CHARS,
  boundedString,
  isValidFieldMapping,
  isValidMappableField,
} from './validation';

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
export interface InjectFillMessage {
  type: 'inject:fill';
  fields: MappableField[];
  mappings: FieldMapping[];
}
export interface InjectCaptureMessage {
  type: 'inject:capture';
  vaultKey: string;
  value: string;
  /** When set, the captured value is also injected into this field. */
  fieldId?: string;
}
export interface VaultDeleteFieldMessage {
  type: 'vault:deleteField';
  fieldKey: string;
}
export interface VaultChangePassphraseMessage {
  type: 'vault:changePassphrase';
  current: string;
  next: string;
}
export interface VaultExportMessage {
  type: 'vault:export';
}
export interface VaultImportMessage {
  type: 'vault:import';
  json: string;
}
export interface VaultWipeMessage {
  type: 'vault:wipe';
}
export interface CaptureRequest {
  fieldId: string;
  vaultKey: string;
  label: string;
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
  | AiMapMessage
  | InjectFillMessage
  | InjectCaptureMessage
  | VaultDeleteFieldMessage
  | VaultChangePassphraseMessage
  | VaultExportMessage
  | VaultImportMessage
  | VaultWipeMessage;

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
      if (!boundedString(request.passphrase, MAX_PASSPHRASE_CHARS)) {
        return { ok: false, error: 'Invalid passphrase' };
      }
      if (request.passphrase.length < 8) {
        return { ok: false, error: 'Passphrase must be at least 8 characters' };
      }
      await vault.create(request.passphrase);
      return { ok: true };
    }
    case 'vault:unlock': {
      if (!boundedString(request.passphrase, MAX_PASSPHRASE_CHARS)) {
        return { ok: false, error: 'Invalid passphrase' };
      }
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
      if (!boundedString(request.fieldKey, MAX_KEY_CHARS) || request.fieldKey === '') {
        return { ok: false, error: 'Invalid field key' };
      }
      if (!boundedString(request.value, MAX_VALUE_CHARS)) {
        return { ok: false, error: 'Invalid field value' };
      }
      // The generic field form must not clobber encrypted AI settings.
      if (request.fieldKey === AI_SETTINGS_FIELD) {
        return { ok: false, error: 'AI settings are managed in the AI settings form' };
      }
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
        func: sentryfillPageAction,
        args: ['scan'],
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
      if (!boundedString(request.apiKey, MAX_VALUE_CHARS) || !boundedString(request.model, MAX_KEY_CHARS)) {
        return { ok: false, error: 'Invalid AI settings' };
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
      if (!Array.isArray(request.fields) || request.fields.length > MAX_BATCH) {
        return { ok: false, error: `At most ${MAX_BATCH} fields per scan` };
      }
      const fields = request.fields.filter(isValidMappableField);
      if (fields.length !== request.fields.length) {
        return { ok: false, error: 'Malformed scan data' };
      }
      const raw = await vault.getField(AI_SETTINGS_FIELD);
      const settings = raw === undefined ? null : parseSettings(raw);
      if (settings === null) {
        return { ok: false, error: 'Configure AI settings first (provider + API key)' };
      }
      const mappings = await mapFields(settings, fields);
      // Annotate which mapped keys already hold a vault value.
      for (const mapping of mappings) {
        if (mapping.vaultKey !== null) {
          mapping.hasValue = await vault.hasField(mapping.vaultKey);
        }
      }
      return { ok: true, data: { mappings } };
    }
    case 'inject:fill': {
      if (!vault.isUnlocked) {
        return { ok: false, error: 'Unlock the vault to fill the form' };
      }
      if (
        !Array.isArray(request.fields) || request.fields.length > MAX_BATCH ||
        !Array.isArray(request.mappings) || request.mappings.length > MAX_BATCH
      ) {
        return { ok: false, error: 'Invalid fill request' };
      }
      if (
        !request.fields.every(isValidMappableField) ||
        !request.mappings.every(isValidFieldMapping)
      ) {
        return { ok: false, error: 'Malformed fill request' };
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) {
        return { ok: false, error: 'No active tab to fill' };
      }
      const fieldById = new Map(request.fields.map((f) => [f.id, f]));
      const fillRequests: FillRequest[] = [];
      const captureRequests: CaptureRequest[] = [];
      for (const mapping of request.mappings) {
        if (mapping.vaultKey === null) continue;
        // Never trust a key that did not come from our schema.
        if (!isValidVaultKey(mapping.vaultKey)) continue;
        const value = await vault.getField(mapping.vaultKey);
        if (value !== undefined) {
          fillRequests.push({ id: mapping.fieldId, value });
        } else {
          const field = fieldById.get(mapping.fieldId);
          captureRequests.push({
            fieldId: mapping.fieldId,
            vaultKey: mapping.vaultKey,
            label: field?.label || field?.placeholder || field?.ariaLabel || mapping.fieldId,
          });
        }
      }
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: sentryfillPageAction,
        args: ['fill', fillRequests],
      });
      const result = results[0]?.result ?? { filled: [], notFound: [] };
      return { ok: true, data: { ...(result as object), captureRequests } };
    }
    case 'inject:capture': {
      if (!vault.isUnlocked) {
        return { ok: false, error: 'Unlock the vault to save captured values' };
      }
      if (!isValidVaultKey(request.vaultKey)) {
        return { ok: false, error: 'Invalid vault key' };
      }
      if (!boundedString(request.value, MAX_VALUE_CHARS)) {
        return { ok: false, error: 'Invalid captured value' };
      }
      if (request.fieldId !== undefined && !boundedString(request.fieldId, MAX_ID_CHARS)) {
        return { ok: false, error: 'Invalid field id' };
      }
      await vault.setField(request.vaultKey, request.value);
      // Optionally push the captured value straight into its field.
      if (request.fieldId !== undefined) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id !== undefined) {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: sentryfillPageAction,
            args: ['fill', [{ id: request.fieldId, value: request.value }]],
          });
        }
      }
      return { ok: true };
    }
    case 'vault:deleteField': {
      if (!vault.isUnlocked) {
        return { ok: false, error: 'Unlock the vault to delete fields' };
      }
      if (!boundedString(request.fieldKey, MAX_KEY_CHARS) || request.fieldKey === '') {
        return { ok: false, error: 'Invalid field key' };
      }
      await vault.deleteField(request.fieldKey);
      return { ok: true };
    }
    case 'vault:changePassphrase': {
      if (
        !boundedString(request.current, MAX_PASSPHRASE_CHARS) ||
        !boundedString(request.next, MAX_PASSPHRASE_CHARS)
      ) {
        return { ok: false, error: 'Invalid passphrase' };
      }
      if (request.next.length < 8) {
        return { ok: false, error: 'New passphrase must be at least 8 characters' };
      }
      const changed = await vault.changePassphrase(request.current, request.next);
      return changed ? { ok: true } : { ok: false, error: 'Incorrect current passphrase' };
    }
    case 'vault:export': {
      if (!vault.isUnlocked) {
        return { ok: false, error: 'Unlock the vault to export' };
      }
      const json = await vault.exportVault();
      return { ok: true, data: { json } };
    }
    case 'vault:import': {
      // Cap at 10 MB: ciphertext-only exports of realistic vaults are tiny.
      if (!boundedString(request.json, MAX_EXPORT_BYTES)) {
        return { ok: false, error: 'Invalid export file' };
      }
      try {
        await vault.importVault(request.json);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      return { ok: true };
    }
    case 'vault:wipe': {
      await vault.wipe();
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener(
  (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: VaultResponse) => void,
  ) => {
    // Defense in depth: only accept messages from our own extension pages.
    if (sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false, error: 'Unauthorized sender' });
      return false;
    }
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
