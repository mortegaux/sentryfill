# MedForm Auto-Fill Project
**Status**: Proposal/Scaffold
**Created**: 2026-12-04

## Overview
A browser extension designed to eliminate the redundancy of medical form filling. It uses AI to understand what a form is asking and fills it using a locally encrypted, zero-knowledge vault.

## Core Principles
1. **Privacy First**: AI never sees the user's medical data, only the questions.
2. **Local Sovereignty**: Data is encrypted on-device with a master password.
3. **Semantic Matching**: Uses LLMs to map varied form labels to a consistent user profile.

## Technical Reference
- **Full Spec**: See `docs/TECHNICAL_SPEC.md` in the project root.
- **Vault Logic**: AES-256-GCM via Web Crypto API.
- **Extension Framework**: Chrome Manifest v3.

## Next Steps
- Implement PBKDF2 key derivation and AES encryption wrapper.
- Build the DOM scanner for input/label extraction.
- Wire up a semantic mapping prompt for the LLM.