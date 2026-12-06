import { describe, expect, it, vi } from 'vitest';
import {
  extractJson,
  isValidVaultKey,
  mapFields,
  validateMappings,
} from '../src/ai/mapping';
import { buildMappingPrompt } from '../src/ai/prompts';
import type { AiSettings, MappableField } from '../src/ai/types';

function field(id: string, label: string): MappableField {
  return {
    id,
    tag: 'input',
    type: 'text',
    name: '',
    label,
    placeholder: '',
    ariaLabel: '',
  };
}

const SETTINGS: AiSettings = {
  provider: 'openai',
  // Test-only fake; intentionally not shaped like a real provider key.
  apiKey: '***',
  model: 'gpt-4o-mini',
};

describe('buildMappingPrompt', () => {
  it('includes labels and metadata', () => {
    const { user } = buildMappingPrompt([field('f0', 'First name')]);
    expect(user).toContain('First name');
    expect(user).toContain('f0');
  });

  it('never contains field values (privacy invariant)', () => {
    const fields = [field('f0', 'Social Security Number')];
    const { system, user } = buildMappingPrompt(fields);
    const serialized = JSON.stringify({ system, user });
    // The type system forbids a `value` property; assert the wire format too.
    expect(serialized).not.toMatch(/"value"/);
    const payloadKeys = Object.keys(
      JSON.parse(user) as { fields: Array<Record<string, unknown>> },
    ).flatMap((_) => Object.keys(JSON.parse(user).fields[0] as object));
    expect(payloadKeys.sort()).toEqual(
      ['ariaLabel', 'id', 'label', 'name', 'placeholder', 'tag', 'type'].sort(),
    );
  });

  it('system prompt carries the vault schema and JSON-only rule', () => {
    const { system } = buildMappingPrompt([]);
    expect(system).toContain('profile.personal.firstName');
    expect(system).toContain('STRICT JSON');
  });
});

describe('isValidVaultKey', () => {
  it('accepts schema-shaped keys', () => {
    expect(isValidVaultKey('profile.personal.firstName')).toBe(true);
    expect(isValidVaultKey('custom.insurance_member_id')).toBe(true);
    expect(isValidVaultKey('simple')).toBe(true);
  });

  it('rejects malformed or excessive keys', () => {
    expect(isValidVaultKey('')).toBe(false);
    expect(isValidVaultKey('has space')).toBe(false);
    expect(isValidVaultKey('a.b.c.d.e')).toBe(false); // > 4 segments
    expect(isValidVaultKey('<script>')).toBe(false);
    expect(isValidVaultKey(null)).toBe(false);
    expect(isValidVaultKey(42)).toBe(false);
  });
});

describe('extractJson', () => {
  it('parses plain JSON', () => {
    expect(extractJson('{"mappings":[]}')).toEqual({ mappings: [] });
  });

  it('tolerates markdown fences and surrounding prose', () => {
    const text = 'Here you go:\n```json\n{"mappings":[{"fieldId":"f0"}]}\n```\nDone!';
    expect(extractJson(text)).toEqual({ mappings: [{ fieldId: 'f0' }] });
  });

  it('throws when no JSON object is present', () => {
    expect(() => extractJson('no json here')).toThrow();
  });
});

describe('validateMappings', () => {
  const fields = [field('f0', 'First name'), field('f1', 'Something else')];

  it('keeps known fieldIds in scan order', () => {
    const parsed = {
      mappings: [
        { fieldId: 'f1', vaultKey: 'custom.other' },
        { fieldId: 'f0', vaultKey: 'profile.personal.firstName' },
      ],
    };
    const result = validateMappings(parsed, fields);
    expect(result.map((m) => m.fieldId)).toEqual(['f0', 'f1']);
    expect(result[0]?.vaultKey).toBe('profile.personal.firstName');
  });

  it('drops unknown fieldIds (hallucinated ids)', () => {
    const parsed = { mappings: [{ fieldId: 'f99', vaultKey: 'x' }] };
    expect(validateMappings(parsed, fields)).toHaveLength(0);
  });

  it('nulls invalid vaultKeys instead of passing them through', () => {
    const parsed = {
      mappings: [
        { fieldId: 'f0', vaultKey: 'bad key with spaces' },
        { fieldId: 'f1', vaultKey: '<img onerror=...>' },
      ],
    };
    const result = validateMappings(parsed, fields);
    expect(result.every((m) => m.vaultKey === null)).toBe(true);
  });

  it('collapses duplicate fieldIds (first wins)', () => {
    const parsed = {
      mappings: [
        { fieldId: 'f0', vaultKey: 'profile.personal.firstName' },
        { fieldId: 'f0', vaultKey: 'profile.personal.lastName' },
      ],
    };
    const result = validateMappings(parsed, fields);
    expect(result).toHaveLength(1);
    expect(result[0]?.vaultKey).toBe('profile.personal.firstName');
  });

  it('throws on structurally invalid responses', () => {
    expect(() => validateMappings(null, fields)).toThrow();
    expect(() => validateMappings({ mappings: 'nope' }, fields)).toThrow();
  });
});

describe('mapFields', () => {
  /** Wrap a mapping payload in an OpenAI-shaped chat completion response. */
  function openaiShaped(mappingsJson: string): string {
    return JSON.stringify({
      choices: [{ message: { content: mappingsJson } }],
    });
  }

  function mockResponse(text: string) {
    return vi.fn().mockResolvedValue(
      new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
  }

  it('returns [] without calling the provider when no fields', async () => {
    const fetchImpl = mockResponse(openaiShaped('{"mappings":[]}'));
    const result = await mapFields(SETTINGS, [], fetchImpl as never);
    expect(result).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('end-to-end with a mocked OpenAI response', async () => {
    const fetchImpl = mockResponse(
      openaiShaped(
        JSON.stringify({
          mappings: [{ fieldId: 'f0', vaultKey: 'profile.personal.firstName' }],
        }),
      ),
    );
    const result = await mapFields(SETTINGS, [field('f0', 'First name')], fetchImpl as never);
    expect(result).toEqual([
      { fieldId: 'f0', vaultKey: 'profile.personal.firstName', hasValue: false },
    ]);
  });

  it('surfaces provider HTTP errors', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response('rate limited', { status: 429 }));
    await expect(
      mapFields(SETTINGS, [field('f0', 'First name')], fetchImpl as never),
    ).rejects.toThrow(/429/);
  });
});

describe('provider request shapes', () => {
  function captureFetch(bodyText = '{"mappings":[]}') {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(bodyText, { status: 200 });
    });
    return { calls, fetchImpl: fetchImpl as never };
  }

  const fields = [field('f0', 'First name')];

  it('OpenAI: bearer auth, json_object mode, system+user messages', async () => {
    const { calls, fetchImpl } = captureFetch(
      JSON.stringify({ choices: [{ message: { content: '{"mappings":[]}' } }] }),
    );
    await mapFields({ ...SETTINGS, provider: 'openai' }, fields, fetchImpl);
    const { url, init } = calls[0] as { url: string; init: RequestInit };
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe(`Bearer ${SETTINGS.apiKey}`);
    const body = JSON.parse(init.body as string);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages).toHaveLength(2);
  });

  it('Anthropic: x-api-key header, version header, system field', async () => {
    const anthropicResponse = JSON.stringify({
      content: [{ type: 'text', text: '{"mappings":[]}' }],
    });
    const { calls, fetchImpl } = captureFetch(anthropicResponse);
    await mapFields({ ...SETTINGS, provider: 'anthropic' }, fields, fetchImpl);
    const { url, init } = calls[0] as { url: string; init: RequestInit };
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe(SETTINGS.apiKey);
    expect(headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(init.body as string);
    expect(typeof body.system).toBe('string');
    expect(body.messages[0].role).toBe('user');
  });

  it('Google: x-goog-api-key header, model in URL path', async () => {
    const googleResponse = JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"mappings":[]}' }] } }],
    });
    const { calls, fetchImpl } = captureFetch(googleResponse);
    await mapFields({ ...SETTINGS, provider: 'google', model: 'gemini-2.5-flash' }, fields, fetchImpl);
    const { url, init } = calls[0] as { url: string; init: RequestInit };
    expect(url).toContain('generativelanguage.googleapis.com');
    expect(url).toContain('gemini-2.5-flash:generateContent');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe(SETTINGS.apiKey);
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
  });
});
