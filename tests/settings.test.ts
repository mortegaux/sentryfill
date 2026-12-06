import { describe, expect, it } from 'vitest';
import {
  maskSettings,
  parseSettings,
  serializeSettings,
} from '../src/ai/settings';
import type { AiSettings } from '../src/ai/types';

const SETTINGS: AiSettings = {
  provider: 'anthropic',
  apiKey: 'sk-secret-key-123',
  model: 'claude-sonnet-4-5',
};

describe('AI settings persistence', () => {
  it('round-trips through serialize/parse', () => {
    expect(parseSettings(serializeSettings(SETTINGS))).toEqual(SETTINGS);
  });

  it('rejects malformed JSON', () => {
    expect(parseSettings('not json')).toBeNull();
  });

  it('rejects unknown providers', () => {
    expect(
      parseSettings(JSON.stringify({ ...SETTINGS, provider: 'mistral' })),
    ).toBeNull();
  });

  it('rejects empty api keys', () => {
    expect(
      parseSettings(JSON.stringify({ ...SETTINGS, apiKey: '' })),
    ).toBeNull();
  });

  it('rejects empty models', () => {
    expect(
      parseSettings(JSON.stringify({ ...SETTINGS, model: '' })),
    ).toBeNull();
  });

  it('rejects non-object payloads', () => {
    expect(parseSettings('"just a string"')).toBeNull();
    expect(parseSettings('null')).toBeNull();
  });
});

describe('maskSettings', () => {
  it('never exposes the API key', () => {
    const masked = maskSettings(SETTINGS);
    expect(masked).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      hasKey: true,
    });
    expect(JSON.stringify(masked)).not.toContain('sk-secret-key-123');
  });

  it('defaults to openai with no key when unset', () => {
    expect(maskSettings(null)).toEqual({
      provider: 'openai',
      model: 'gpt-4o-mini',
      hasKey: false,
    });
  });
});
