# SentryFill Security Review

Last review: 2026-12-05 (Phase 4 hardening pass)

## Phase 4 audit results (2026-12-05)

- **Dependency audit**: production dependencies - 0 known vulnerabilities.
  Dev toolchain initially carried 6 advisories (vitest/vite/tinypool/esbuild,
  all concerning dev- or UI-server attack surfaces never used by this
  project); resolved by upgrading vitest 2.x -> 5.1.2. `npm audit` is now
  clean at all severity levels. The shipped `dist/` contains none of these
  packages (build-time only).
- **Crypto review** (`src/vault/crypto.ts`, `src/vault/vault.ts`): CSPRNG
  IVs, AES-256-GCM with per-encryption fresh IV, non-extractable derived
  key, verifier-based unlock (no password hash or key material persisted),
  GCM authentication detects tampering. No findings.
- **Message API review** (`src/background/index.ts`,
  `src/background/validation.ts`): sender-id check on every message;
  every handler validates and bounds inbound payloads (passphrase, keys,
  values, batch sizes, export size); AI mapping responses are strictly
  validated before they can influence injection. Regression tests in
  `tests/validation.test.ts`.
- **Known residual risk - prompt injection via form labels**: a malicious
  page could craft labels meant to steer the AI into mapping a field to an
  unexpected vault key. Blast radius is bounded: mapped keys must match the
  vault-key schema, values are only ever written into fields of the page
  being scanned (never exfiltrated), and filling requires an explicit user
  click on "Fill form" after reviewing the mapping summary.

## Permission model

- `storage` - vault metadata + AI settings (encrypted at rest).
- `scripting` + `activeTab` - page scan/fill run via
  `chrome.scripting.executeScript` on the user-invoked active tab only.
  No permanent host permissions; no `<all_urls>`. `activeTab` grants
  temporary access when the user clicks the extension action, which is
  also what makes injection succeed without a site-access grant.
- No `content_scripts` registration: nothing runs on pages unless the
  user explicitly triggers a scan/fill.

## Content Script CSP

Extension pages declare an explicit strict CSP (stricter than the MV3
default): `script-src 'self'; object-src 'self'; base-uri 'self';
form-action 'self'`. No remote code, no inline scripts.

## XSS review of injected page action (`src/content/scan.ts`)

- The injected function is fully self-contained (verified post-bundle by
  extracting the minified source and parsing it standalone; only page
  globals referenced: `document`, `CSS`, `Set`, `Map`, `Array`, `Object`,
  `Event`, `HTML*Element.prototype`).
- **Write-only on values**: fill uses the native property setter plus
  `input`/`change` events. It never reads pre-existing field values.
- **No HTML injection surface**: the function never uses `innerHTML`,
  `outerHTML`, `insertAdjacentHTML`, or `document.write`. A repo-wide
  grep of `src/` confirms zero occurrences (2026-12-05). Labels are read
  via `textContent` (safe) and only ever written back as input `value`
  or popup text nodes.
- Popup DOM updates use `textContent` / `replaceChildren` / `createElement`
  only; no `innerHTML` anywhere in `src/`.

## Message API boundary (`src/background/index.ts`)

- Sender check: messages are rejected unless `sender.id ===
  chrome.runtime.id` (defense in depth; web pages cannot reach the SW
  since no `externally_connectable` is declared).
- Every handler validates inbound state: vault operations require an
  unlocked vault; `ai:settings:set` validates the provider id; AI mapping
  responses are strictly validated (unknown field ids dropped, malformed
  vault keys nulled) before they can influence injection;
  `inject:capture` validates the vault key format.
- The derived key is non-extractable and held in memory only; the MV3
  service worker may terminate at any time, which only forces re-unlock.

## Crypto (summary; full audit tracked separately)

- AES-256-GCM with a PBKDF2-HMAC-SHA256 derived key (600k iterations,
  16-byte salt, fresh 12-byte IV per encryption).
- Passphrase verified via an encrypted known-plaintext verifier; no key
  material or password hash is ever persisted. GCM authentication
  detects tampering with ciphertext or IV.
- Ciphertext blobs live in IndexedDB; only opaque blobs + non-secret
  metadata live in `chrome.storage.local`.

## AI privacy boundary

- The AI provider receives form labels/question text only. The transfer
  type (`MappableField`) has no `value` property by design, and a test
  serializes the full prompt asserting no value data can be present.
- User-supplied API keys are stored encrypted in the vault
  (`settings.ai`), are never returned to the popup (masked), and are sent
  only as the provider auth header.
