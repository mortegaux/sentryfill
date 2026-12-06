/**
 * Mapping orchestration: build prompt -> call provider -> parse + validate.
 *
 * Validation is strict: unknown fieldIds are dropped, malformed vaultKeys
 * are nulled, duplicates collapse. A hallucinated key can therefore never
 * reach the injection layer.
 */

import { buildMappingPrompt } from './prompts';
import { callProvider, type FetchLike } from './providers';
import type { AiSettings, FieldMapping, MappableField } from './types';

/** Vault keys: dot-separated path segments of [A-Za-z0-9_-], max 4 segments. */
const VAULT_KEY_RE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,3}$/;

export function isValidVaultKey(key: unknown): key is string {
  return typeof key === 'string' && VAULT_KEY_RE.test(key);
}

/**
 * Extract the first JSON object from model output, tolerating stray
 * markdown fences or surrounding prose.
 */
export function extractJson(text: string): unknown {
  const stripped = text.replace(/```(?:json)?/gi, '');
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('No JSON object in model response');
  }
  return JSON.parse(stripped.slice(start, end + 1));
}

interface RawMapping {
  fieldId?: unknown;
  vaultKey?: unknown;
}

/** Validate a parsed provider response against the scanned field set. */
export function validateMappings(
  parsed: unknown,
  fields: MappableField[],
): FieldMapping[] {
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Mapping response is not an object');
  }
  const raw = (parsed as { mappings?: unknown }).mappings;
  if (!Array.isArray(raw)) throw new Error('Mapping response missing mappings[]');

  const validIds = new Set(fields.map((field) => field.id));
  const byId = new Map<string, FieldMapping>();
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { fieldId, vaultKey } = entry as RawMapping;
    if (typeof fieldId !== 'string' || !validIds.has(fieldId)) continue;
    if (byId.has(fieldId)) continue;
    byId.set(fieldId, {
      fieldId,
      vaultKey: isValidVaultKey(vaultKey) ? vaultKey : null,
      hasValue: false,
    });
  }
  // Preserve scan order for stable UI rendering.
  return fields
    .map((field) => byId.get(field.id))
    .filter((mapping): mapping is FieldMapping => mapping !== undefined);
}

export async function mapFields(
  settings: AiSettings,
  fields: MappableField[],
  fetchImpl?: FetchLike,
): Promise<FieldMapping[]> {
  if (fields.length === 0) return [];
  const prompt = buildMappingPrompt(fields);
  const text = await callProvider(settings, prompt, fetchImpl);
  return validateMappings(extractJson(text), fields);
}
