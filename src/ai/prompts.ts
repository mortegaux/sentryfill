/**
 * Prompt construction for semantic field mapping.
 *
 * The user payload contains ONLY field labels and metadata. Values never
 * appear in MappableField, so they cannot leak into the prompt by accident.
 */

import type { MappableField } from './types';

/** Canonical vault schema handed to the model (mirrors docs/TECHNICAL_SPEC.md). */
export const VAULT_SCHEMA = [
  'profile.personal.firstName',
  'profile.personal.lastName',
  'profile.personal.dob',
  'profile.personal.ssn',
  'profile.personal.phone',
  'profile.personal.email',
  'profile.address.home',
  'profile.address.mailing',
  'profile.medical.bloodType',
  'profile.medical.allergies',
  'profile.medical.currentMedications',
  'profile.medical.insuranceProvider',
  'profile.medical.insuranceMemberId',
  'profile.medical.pharmacy',
  'profile.medical.primaryProvider',
  'profile.emergencyContact.name',
  'profile.emergencyContact.phone',
  'profile.emergencyContact.relationship',
].join('\n');

const SYSTEM_PROMPT = `You map medical-form questions to keys in a user's private vault.

Respond with STRICT JSON only, no markdown, no commentary:
{"mappings":[{"fieldId":"<id>","vaultKey":"<key or null>"}]}

Rules:
- One mapping entry per input field. Use the exact fieldId given.
- Prefer keys from this vault schema:
${VAULT_SCHEMA}
- If no schema key fits but the question is clearly answerable from a user
  profile, propose a new key: custom.<snake_case_name>.
- If the question is not user-profile data (e.g. appointment scheduling,
  captcha, free-text clinical notes), set vaultKey to null.
- You receive labels and metadata ONLY. Never ask for, guess, or include any
  user data or answers.`;

export interface MappingPrompt {
  system: string;
  user: string;
}

/**
 * Build the mapping prompt. Only allowlisted metadata keys are serialized,
 * so even a future field type with a value property could not leak it.
 */
export function buildMappingPrompt(fields: MappableField[]): MappingPrompt {
  const payload = fields.map((field) => ({
    id: field.id,
    label: field.label,
    type: field.type,
    tag: field.tag,
    name: field.name,
    placeholder: field.placeholder,
    ariaLabel: field.ariaLabel,
  }));
  return {
    system: SYSTEM_PROMPT,
    user: JSON.stringify({ fields: payload }),
  };
}
