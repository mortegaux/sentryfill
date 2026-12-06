# SentryFill

**Status**: In development (Phase 1 complete)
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

Phase 1 (extension scaffold + local encrypted storage) is implemented:

- `src/vault/crypto.ts` - PBKDF2 key derivation + AES-256-GCM encrypt/decrypt,
  passphrase verifier, tamper detection.
- `src/vault/storage.ts` - `chrome.storage.local` and IndexedDB adapters
  (plus in-memory adapters for tests).
- `src/vault/vault.ts` - `VaultManager`: create / unlock / lock / wipe and
  encrypted field get/set.
- `src/background/index.ts` - MV3 service worker owning the in-memory vault.
- `src/popup/` - create / unlock / lock UI and field management.

## Development

```sh
npm install
npm run typecheck   # strict tsc, no emit
npm test            # vitest (crypto + vault, 29 tests)
npm run build       # typecheck + vite/CRXJS production build -> dist/
```

Load `dist/` via chrome://extensions (Load unpacked) to test the extension.

## Technical reference

- **Full spec**: `docs/TECHNICAL_SPEC.md`
- **Vault logic**: AES-256-GCM via Web Crypto API
- **Extension framework**: Chrome Manifest V3 via CRXJS + Vite

## Roadmap

- **Phase 1** ✅ Extension scaffold + local encrypted storage
- **Phase 2** DOM extraction logic + AI semantic mapping
- **Phase 3** Field injection and "missing field" capture loop
- **Phase 4** Hardening, auditing, and management UI
