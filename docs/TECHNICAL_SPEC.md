# Project: MedForm Auto-Fill
**Goal**: A secure, AI-powered browser tool to extract questions from medical forms and auto-fill them using a locally encrypted user vault.

## 1. Technical Architecture

### Component Stack
- **Frontend**: Chrome Extension (Manifest v3)
- **Runtime**: TypeScript + Vite (via CRXJS)
- **Storage**: `chrome.storage.local` (for app state) + `IndexedDB` (for the encrypted vault)
- **Encryption**: Web Crypto API (AES-256-GCM)
- **AI Integration**: LLM via API (OpenAI/Anthropic/Google) for semantic field mapping.

### Data Flow
1. **Page Scan**: Content Script extracts all `<label>`, `placeholder`, and `aria-label` attributes from the DOM.
2. **Mapping Request**: Extension sends the extracted labels to the AI provider.
3. **Semantic Resolution**: AI returns a JSON map: `{ "label": "Home Address", "key": "user.address.home" }`.
4. **Local Retrieval**: Extension looks up `user.address.home` in the local encrypted vault.
5. **Injection**: Extension populates the input field with the decrypted value.
6. **Capture**: If a key is missing, the user is prompted to provide the value, which is then encrypted and stored.

## 2. Security Model (Zero-Knowledge)

### Vault Encryption
- **Master Key**: Derived from a user-provided passphrase using PBKDF2.
- **Storage**: All PII (Personally Identifiable Information) is stored as encrypted blobs.
- **AI Privacy**: The AI is only sent the **question/label**, never the **answer/value**. The decryption and injection happen entirely on the client side.

### Permission Scope
- **Host Permissions**: Requested on a per-site basis or via `activeTab` to minimize surveillance risk.
- **Content Security Policy (CSP)**: Strict policies to prevent XSS and data exfiltration.

## 3. Data Schema (Vault)
```json
{
  "profile": {
    "personal": {
      "firstName": "...",
      "lastName": "...",
      "dob": "...",
      "ssn": "..."
    },
    "address": {
      "home": "...",
      "mailing": "..."
    },
    "medical": {
      "bloodType": "...",
      "allergies": "...",
      "currentMedications": "..."
    }
  },
  "customFields": {
    "site_specific_key": "value"
  }
}
```

## 4. Implementation Roadmap
- **Phase 1**: Basic extension scaffold + local encrypted storage.
- **Phase 2**: DOM extraction logic + AI semantic mapping.
- **Phase 3**: Field injection and "missing field" capture loop.
- **Phase 4**: Hardening, auditing, and PWA-style management UI.