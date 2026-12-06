# SentryFill

**Status**: In development (Phases 1-4 complete)
**Created**: 2026-12-04

A Chrome extension (Manifest V3) that eliminates the redundancy of medical
form filling. AI reads what a form is asking and fills it from a locally
encrypted, zero-knowledge vault.

## Core principles

1. **Privacy first**: the AI only ever sees form *questions/labels*, never the
   user's *answers*. Decryption and injection happen entirely on-device.
2. **Local sovereignty**: all PII is encrypted on-device with AES-256-GCM,
   keyed by a passphrase-derived key (PBKDF2, 600k iterations). No key
   material is ever stored.
3. **Semantic matching**: an LLM maps varied form labels to a consistent
   vault profile schema.

## Current state

Phases 1-4 (scaffold + encrypted storage, DOM extraction + AI mapping, field
injection + capture, hardening + management) are implemented:

**Phase 1**
- `src/vault/crypto.ts` - PBKDF2 key derivation + AES-256-GCM encrypt/decrypt,
  passphrase verifier, tamper detection.
- `src/vault/storage.ts` - `chrome.storage.local` and IndexedDB adapters
  (plus in-memory adapters for tests).
- `src/vault/vault.ts` - `VaultManager`: create / unlock / lock / wipe and
  encrypted field get/set.
- `src/background/index.ts` - MV3 service worker owning the in-memory vault.
- `src/popup/` - create / unlock / lock UI and field management.

**Phase 2**
- `src/content/scan.ts` - self-contained page action (scan + fill from one
  traversal) injected via `chrome.scripting.executeScript` (activeTab-style,
  no permanent host permissions). Scan extracts label / placeholder /
  aria-label only; input values are never read.
- `src/ai/` - semantic mapping: prompt builder (labels only), OpenAI /
  Anthropic / Google adapters, strict response validation (unknown fieldIds
  dropped, malformed vault keys nulled).
- User-supplied API keys are stored encrypted inside the vault
  (`settings.ai`), never in plaintext storage.
- Popup: AI settings form + "Scan & map current page" flow.

**Phase 3**
- Field injection: mapped fields with a vault value are written into the page
  (native setter + input/change events for framework compatibility; selects
  only fill when the option exists).
- Missing-field capture loop: mapped fields with no vault value surface as
  prompts; entering a value saves it encrypted to the vault and fills the
  field in one step.
- Scan and fill share a single code path, so they can never diverge.

**Phase 4**
- Hardening: `activeTab` + explicit strict CSP; sender-id check on every
  message; bounded input validation on all handlers
  (`src/background/validation.ts` + regression tests). See
  `docs/SECURITY.md` for the full review.
- Vault management: delete fields, change passphrase (full re-encryption
  with a fresh salt), encrypted export/import (ciphertext-only backups that
  stay zero-knowledge), and vault wipe from the popup.
- Dependency audit: production deps clean; dev toolchain upgraded to clear
  all known advisories.

## Development

```sh
npm install
npm run typecheck   # strict tsc, no emit
npm test            # vitest (crypto, vault, management, scanner, mapping, settings, validation)
npm run build       # typecheck + vite/CRXJS production build -> dist/
```

Load `dist/` via chrome://extensions (Load unpacked) to test the extension.

## Technical reference

- **Full spec**: `docs/TECHNICAL_SPEC.md`
- **Security review**: `docs/SECURITY.md`
- **Vault logic**: AES-256-GCM via Web Crypto API
- **Extension framework**: Chrome Manifest V3 via CRXJS + Vite

## Roadmap

- **Phase 1** ✅ Extension scaffold + local encrypted storage
- **Phase 2** ✅ DOM extraction logic + AI semantic mapping (user-supplied API keys)
- **Phase 3** ✅ Field injection and "missing field" capture loop
- **Phase 4** ✅ Hardening, auditing, and management UI
