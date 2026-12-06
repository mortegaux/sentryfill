/** AI semantic mapping types. */

export type ProviderId = 'openai' | 'anthropic' | 'google';

export const PROVIDER_IDS: readonly ProviderId[] = ['openai', 'anthropic', 'google'];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * A form field eligible for mapping. Deliberately has no `value` property:
 * the type system itself prevents values from reaching the AI layer.
 */
export interface MappableField {
  id: string;
  tag: 'input' | 'select' | 'textarea';
  type: string;
  name: string;
  label: string;
  placeholder: string;
  ariaLabel: string;
}

/** AI settings as persisted inside the encrypted vault. */
export interface AiSettings {
  provider: ProviderId;
  apiKey: string;
  model: string;
}

/** One resolved mapping for a scanned field. */
export interface FieldMapping {
  fieldId: string;
  /** Null when the AI could not map the field to any vault key. */
  vaultKey: string | null;
  /** Whether the vault currently holds a value for vaultKey. */
  hasValue: boolean;
}

export const DEFAULT_MODELS: Record<ProviderId, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  google: 'gemini-2.5-flash',
};
