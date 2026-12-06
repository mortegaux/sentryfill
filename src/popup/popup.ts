/** Popup UI: create / unlock / lock the vault and manage saved fields. */

import type { VaultRequest, VaultResponse } from '../background/index';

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
    await refreshFields();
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

void render();
