/**
 * Input validation for the background message API.
 *
 * Defense in depth: messages come only from our own extension pages
 * (sender-checked in the listener), but every inbound payload is still
 * validated and bounded here before it can reach the vault, the page,
 * or the network.
 */

import type { FieldMapping, MappableField } from '../ai/types';

/** Input bounds for message handlers. */
export const MAX_PASSPHRASE_CHARS = 1024;
export const MAX_VALUE_CHARS = 100_000;
export const MAX_KEY_CHARS = 200;
export const MAX_ID_CHARS = 300;
export const MAX_TEXT_CHARS = 1000;
export const MAX_BATCH = 200;
export const MAX_EXPORT_BYTES = 10 * 1024 * 1024;

export function boundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

export function isValidMappableField(value: unknown): value is MappableField {
  if (typeof value !== 'object' || value === null) return false;
  const f = value as Record<string, unknown>;
  return (
    boundedString(f['id'], MAX_ID_CHARS) &&
    boundedString(f['tag'], 50) &&
    boundedString(f['type'], 50) &&
    boundedString(f['name'], MAX_TEXT_CHARS) &&
    boundedString(f['label'], MAX_TEXT_CHARS) &&
    boundedString(f['placeholder'], MAX_TEXT_CHARS) &&
    boundedString(f['ariaLabel'], MAX_TEXT_CHARS)
  );
}

export function isValidFieldMapping(value: unknown): value is FieldMapping {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  if (!boundedString(m['fieldId'], MAX_ID_CHARS)) return false;
  if (m['vaultKey'] !== null && !boundedString(m['vaultKey'], MAX_KEY_CHARS)) {
    return false;
  }
  return typeof m['hasValue'] === 'boolean';
}
