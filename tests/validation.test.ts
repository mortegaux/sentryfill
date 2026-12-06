/** Regression tests for the message-API input validation layer. */

import { describe, expect, it } from 'vitest';
import {
  MAX_ID_CHARS,
  MAX_KEY_CHARS,
  MAX_TEXT_CHARS,
  boundedString,
  isValidFieldMapping,
  isValidMappableField,
} from '../src/background/validation';
import type { MappableField } from '../src/ai/types';

function validField(overrides: Partial<MappableField> = {}): MappableField {
  return {
    id: 'f0:firstName',
    tag: 'input',
    type: 'text',
    name: 'firstName',
    label: 'First name',
    placeholder: '',
    ariaLabel: '',
    ...overrides,
  };
}

describe('boundedString', () => {
  it('accepts strings within the bound', () => {
    expect(boundedString('hello', 10)).toBe(true);
    expect(boundedString('', 10)).toBe(true);
  });

  it('rejects oversized strings and non-strings', () => {
    expect(boundedString('x'.repeat(11), 10)).toBe(false);
    expect(boundedString(42, 10)).toBe(false);
    expect(boundedString(null, 10)).toBe(false);
    expect(boundedString(undefined, 10)).toBe(false);
    expect(boundedString({}, 10)).toBe(false);
  });
});

describe('isValidMappableField', () => {
  it('accepts a well-formed field', () => {
    expect(isValidMappableField(validField())).toBe(true);
  });

  it('rejects non-objects and null', () => {
    expect(isValidMappableField(null)).toBe(false);
    expect(isValidMappableField('f0:x')).toBe(false);
    expect(isValidMappableField(7)).toBe(false);
  });

  it('rejects oversized ids and labels (bounds abuse)', () => {
    expect(isValidMappableField(validField({ id: 'x'.repeat(MAX_ID_CHARS + 1) }))).toBe(false);
    expect(
      isValidMappableField(validField({ label: 'x'.repeat(MAX_TEXT_CHARS + 1) })),
    ).toBe(false);
  });

  it('rejects fields missing required properties', () => {
    const { id: _id, ...withoutId } = validField();
    expect(isValidMappableField(withoutId)).toBe(false);
  });

  it('rejects fields carrying unexpected value-like data', () => {
    // A field smuggled with a `value` property still passes shape checks,
    // but the prompt builder allowlists keys, so it can never be serialized.
    const smuggled = { ...validField(), value: 'secret' } as unknown;
    expect(isValidMappableField(smuggled)).toBe(true); // shape-only check
    // The privacy guarantee lives in buildMappingPrompt's allowlist
    // (asserted in mapping.test.ts), not in this validator.
  });
});

describe('isValidFieldMapping', () => {
  it('accepts well-formed mappings, including null vaultKey', () => {
    expect(
      isValidFieldMapping({ fieldId: 'f0:x', vaultKey: 'profile.personal.firstName', hasValue: true }),
    ).toBe(true);
    expect(isValidFieldMapping({ fieldId: 'f0:x', vaultKey: null, hasValue: false })).toBe(true);
  });

  it('rejects malformed fieldIds, vaultKeys, and missing hasValue', () => {
    expect(isValidFieldMapping({ fieldId: 'x'.repeat(MAX_ID_CHARS + 1), vaultKey: null, hasValue: false })).toBe(false);
    expect(isValidFieldMapping({ fieldId: 'f0:x', vaultKey: 'x'.repeat(MAX_KEY_CHARS + 1), hasValue: false })).toBe(false);
    expect(isValidFieldMapping({ fieldId: 'f0:x', vaultKey: null })).toBe(false);
    expect(isValidFieldMapping({ fieldId: 5, vaultKey: null, hasValue: false })).toBe(false);
    expect(isValidFieldMapping(null)).toBe(false);
  });
});
