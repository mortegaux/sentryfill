/** AI settings persistence (stored encrypted inside the vault). */

import {
  DEFAULT_MODELS,
  isProviderId,
  type AiSettings,
  type ProviderId,
} from './types';

/** Vault field key holding the serialized AI settings JSON. */
export const AI_SETTINGS_FIELD = 'settings.ai';

export function serializeSettings(settings: AiSettings): string {
  return JSON.stringify(settings);
}

/** Parse vault-stored settings; returns null when malformed. */
export function parseSettings(raw: string): AiSettings | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (!isProviderId(record['provider'])) return null;
  if (typeof record['apiKey'] !== 'string' || record['apiKey'] === '') return null;
  if (typeof record['model'] !== 'string' || record['model'] === '') return null;
  return {
    provider: record['provider'],
    apiKey: record['apiKey'],
    model: record['model'],
  };
}

/** Settings shape safe to send to the popup (never includes the API key). */
export interface MaskedAiSettings {
  provider: ProviderId;
  model: string;
  hasKey: boolean;
}

export function maskSettings(settings: AiSettings | null): MaskedAiSettings {
  if (settings === null) {
    return { provider: 'openai', model: DEFAULT_MODELS['openai'] as string, hasKey: false };
  }
  return { provider: settings.provider, model: settings.model, hasKey: true };
}
