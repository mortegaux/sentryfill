/** Popup UI: create / unlock / lock the vault and manage saved fields. */

import type { VaultRequest, VaultResponse, CaptureRequest } from '../background/index';
import type { ScannedField } from '../content/scan';
import type { FieldMapping } from '../ai/types';
import type { ProviderId } from '../ai/types';

function send(request: VaultRequest): Promise<VaultResponse> {
  return chrome.runtime.sendMessage(request);
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const $input = (id: string): HTMLInputElement => $<HTMLInputElement>(id);

const statusEl = $('status');
const viewCreate = $('view-create');
const viewUnlock = $('view-unlock');
const viewUnlocked = $('view-unlocked');
const createError = $('create-error');
const unlockError = $('unlock-error');
const fieldList = $('field-list');
const aiError = $('ai-error');
const aiKeyState = $('ai-key-state');
const scanStatus = $('scan-status');
const scanResults = $('scan-results');
const fillFormBtn = $<HTMLButtonElement>('fill-form');
const captureSection = $('capture-section');
const captureList = $('capture-list');

/** Last successful scan + mapping, kept for the fill step. */
let lastFields: ScannedField[] = [];
let lastMappings: FieldMapping[] = [];

function showError(el: HTMLElement, message: string): void {
  el.textContent = message;
  el.hidden = false;
}

function hideError(el: HTMLElement): void {
  el.hidden = true;
  el.textContent = '';
}

async function refreshFields(): Promise<void> {
  const response = await send({ type: 'vault:fields' });
  fieldList.replaceChildren();
  const keys = (response.data as { keys?: string[] } | undefined)?.keys ?? [];
  if (keys.length === 0) {
    const li = document.createElement('li');
    li.textContent = '(none yet)';
    fieldList.append(li);
    return;
  }
  for (const key of keys) {
    const li = document.createElement('li');
    li.textContent = key;
    fieldList.append(li);
  }
}

async function render(): Promise<void> {
  const response = await send({ type: 'vault:state' });
  if (!response.ok) {
    statusEl.textContent = 'Error reaching extension background';
    return;
  }
  const { initialized, unlocked } = response.data as {
    initialized: boolean;
    unlocked: boolean;
  };

  viewCreate.hidden = initialized;
  viewUnlock.hidden = !initialized || unlocked;
  viewUnlocked.hidden = !unlocked;

  if (!initialized) {
    statusEl.textContent = 'No vault on this device yet';
  } else if (unlocked) {
    statusEl.textContent = 'Unlocked';
    await Promise.all([refreshFields(), loadAiSettings()]);
  } else {
    statusEl.textContent = 'Vault locked';
  }
}

$('form-create').addEventListener('submit', (event) => {
  event.preventDefault();
  hideError(createError);
  const passphrase = $input('create-passphrase').value;
  const confirm = $input('create-confirm').value;
  if (passphrase !== confirm) {
    showError(createError, 'Passphrases do not match');
    return;
  }
  void (async () => {
    const response = await send({ type: 'vault:create', passphrase });
    if (!response.ok) {
      showError(createError, response.error ?? 'Failed to create vault');
      return;
    }
    await render();
  })();
});

$('form-unlock').addEventListener('submit', (event) => {
  event.preventDefault();
  hideError(unlockError);
  const passphrase = $input('unlock-passphrase').value;
  void (async () => {
    const response = await send({ type: 'vault:unlock', passphrase });
    if (!response.ok) {
      showError(unlockError, response.error ?? 'Failed to unlock');
      return;
    }
    await render();
  })();
});

$('form-field').addEventListener('submit', (event) => {
  event.preventDefault();
  const fieldKey = $input('field-key').value.trim();
  const value = $input('field-value').value;
  if (!fieldKey) return;
  void (async () => {
    await send({ type: 'vault:setField', fieldKey, value });
    $input('field-key').value = '';
    $input('field-value').value = '';
    await refreshFields();
  })();
});

$('lock').addEventListener('click', () => {
  void (async () => {
    await send({ type: 'vault:lock' });
    await render();
  })();
});

interface MaskedSettings {
  provider: ProviderId;
  model: string;
  hasKey: boolean;
}

async function loadAiSettings(): Promise<void> {
  const response = await send({ type: 'ai:settings:get' });
  if (!response.ok) return;
  const settings = response.data as MaskedSettings;
  $<HTMLSelectElement>('ai-provider').value = settings.provider;
  $input('ai-model').value = settings.model;
  $input('ai-key').value = '';
  $input('ai-key').placeholder = settings.hasKey ? '(key stored, enter to replace)' : 'sk-...';
  aiKeyState.textContent = settings.hasKey
    ? 'An API key is stored encrypted in your vault.'
    : 'No API key stored yet.';
}

$('form-ai').addEventListener('submit', (event) => {
  event.preventDefault();
  hideError(aiError);
  const provider = $<HTMLSelectElement>('ai-provider').value;
  const apiKey = $input('ai-key').value;
  const model = $input('ai-model').value;
  void (async () => {
    const response = await send({ type: 'ai:settings:set', provider, apiKey, model });
    if (!response.ok) {
      showError(aiError, response.error ?? 'Failed to save AI settings');
      return;
    }
    await loadAiSettings();
  })();
});

function renderScanResults(fields: ScannedField[], mappings: FieldMapping[]): void {
  scanResults.replaceChildren();
  const byId = new Map(mappings.map((mapping) => [mapping.fieldId, mapping]));
  for (const field of fields) {
    const mapping = byId.get(field.id);
    const li = document.createElement('li');
    const label = field.label || field.placeholder || field.ariaLabel || '(unlabeled)';
    if (mapping?.vaultKey) {
      const state = mapping.hasValue ? 'ready' : 'no value yet';
      li.textContent = `${label} -> ${mapping.vaultKey} (${state})`;
    } else {
      li.textContent = `${label} -> no match`;
    }
    scanResults.append(li);
  }
}

$('scan-map').addEventListener('click', () => {
  scanStatus.textContent = 'Scanning page...';
  scanResults.replaceChildren();
  captureSection.hidden = true;
  captureList.replaceChildren();
  fillFormBtn.disabled = true;
  void (async () => {
    const scan = await send({ type: 'scan:page' });
    if (!scan.ok) {
      scanStatus.textContent = scan.error ?? 'Scan failed';
      return;
    }
    const fields = (scan.data as { fields: ScannedField[] }).fields;
    if (fields.length === 0) {
      scanStatus.textContent = 'No form fields found on this page.';
      return;
    }
    scanStatus.textContent = `Found ${fields.length} fields. Mapping with AI...`;
    const map = await send({ type: 'ai:map', fields });
    if (!map.ok) {
      scanStatus.textContent = map.error ?? 'Mapping failed';
      return;
    }
    const mappings = (map.data as { mappings: FieldMapping[] }).mappings;
    const matched = mappings.filter((mapping) => mapping.vaultKey !== null).length;
    scanStatus.textContent = `Mapped ${matched}/${mappings.length} fields.`;
    lastFields = fields;
    lastMappings = mappings;
    fillFormBtn.disabled = matched === 0;
    renderScanResults(fields, mappings);
  })();
});

function renderCaptures(requests: CaptureRequest[]): void {
  captureList.replaceChildren();
  if (requests.length === 0) {
    captureSection.hidden = true;
    return;
  }
  captureSection.hidden = false;
  for (const req of requests) {
    const row = document.createElement('div');
    row.className = 'capture-row';

    const label = document.createElement('label');
    label.textContent = req.label;
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = req.vaultKey;

    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = 'Save & fill';
    save.addEventListener('click', () => {
      const value = input.value;
      if (value === '') return;
      save.disabled = true;
      void (async () => {
        const response = await send({
          type: 'inject:capture',
          vaultKey: req.vaultKey,
          value,
          fieldId: req.fieldId,
        });
        if (response.ok) {
          save.textContent = 'Saved';
          input.disabled = true;
          await refreshFields();
        } else {
          save.disabled = false;
          save.textContent = response.error ?? 'Retry';
        }
      })();
    });

    row.append(label, input, save);
    captureList.append(row);
  }
}

fillFormBtn.addEventListener('click', () => {
  if (lastFields.length === 0) return;
  fillFormBtn.disabled = true;
  scanStatus.textContent = 'Filling form...';
  void (async () => {
    const response = await send({
      type: 'inject:fill',
      fields: lastFields,
      mappings: lastMappings,
    });
    fillFormBtn.disabled = false;
    if (!response.ok) {
      scanStatus.textContent = response.error ?? 'Fill failed';
      return;
    }
    const data = response.data as {
      filled: string[];
      notFound: string[];
      captureRequests: CaptureRequest[];
    };
    const parts = [`Filled ${data.filled.length} field(s).`];
    if (data.notFound.length > 0) {
      parts.push(`${data.notFound.length} no longer on page.`);
    }
    if (data.captureRequests.length > 0) {
      parts.push(`${data.captureRequests.length} need a value.`);
    }
    scanStatus.textContent = parts.join(' ');
    renderCaptures(data.captureRequests);
  })();
});

void render();
