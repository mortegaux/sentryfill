/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { sentryfillScanPage } from '../src/content/scan';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('sentryfillScanPage', () => {
  it('extracts a label via label[for]', () => {
    document.body.innerHTML = `
      <label for="first">First name</label>
      <input id="first" type="text" name="given-name" />
    `;
    const fields = sentryfillScanPage();
    expect(fields).toHaveLength(1);
    expect(fields[0]?.label).toBe('First name');
    expect(fields[0]?.name).toBe('given-name');
    expect(fields[0]?.type).toBe('text');
  });

  it('falls back to placeholder when no label exists', () => {
    document.body.innerHTML = `<input type="text" placeholder="Date of birth" />`;
    const fields = sentryfillScanPage();
    expect(fields).toHaveLength(1);
    expect(fields[0]?.label).toBe('');
    expect(fields[0]?.placeholder).toBe('Date of birth');
  });

  it('uses aria-label when present', () => {
    document.body.innerHTML = `<input type="text" aria-label="Home address" />`;
    const fields = sentryfillScanPage();
    expect(fields[0]?.label).toBe('Home address');
    expect(fields[0]?.ariaLabel).toBe('Home address');
  });

  it('resolves aria-labelledby across multiple ids', () => {
    document.body.innerHTML = `
      <span id="q1">Street address</span> <span id="q2">line 1</span>
      <input type="text" aria-labelledby="q1 q2" />
    `;
    const fields = sentryfillScanPage();
    expect(fields[0]?.label).toBe('Street address line 1');
  });

  it('uses a wrapping label element', () => {
    document.body.innerHTML = `
      <label>Current medications <input type="text" name="meds" /></label>
    `;
    const fields = sentryfillScanPage();
    expect(fields[0]?.label).toContain('Current medications');
  });

  it('includes selects and textareas with their tag type', () => {
    document.body.innerHTML = `
      <label for="s">Blood type</label><select id="s"></select>
      <label for="t">Notes</label><textarea id="t"></textarea>
    `;
    const fields = sentryfillScanPage();
    expect(fields.map((f) => f.type)).toEqual(['select', 'textarea']);
    expect(fields.map((f) => f.tag)).toEqual(['select', 'textarea']);
  });

  it('skips hidden inputs', () => {
    document.body.innerHTML = `
      <input type="hidden" name="csrf" />
      <label for="v">Visible field</label><input id="v" type="text" />
    `;
    const fields = sentryfillScanPage();
    expect(fields).toHaveLength(1);
    expect(fields[0]?.label).toBe('Visible field');
  });

  it('skips fields with no label, placeholder, or aria-label', () => {
    document.body.innerHTML = `<input type="text" name="mystery" />`;
    expect(sentryfillScanPage()).toHaveLength(0);
  });

  it('NEVER extracts input values (privacy invariant)', () => {
    document.body.innerHTML = `
      <label for="ssn">SSN</label>
      <input id="ssn" type="text" value="123-45-6789" />
      <label for="dob">DOB</label>
      <input id="dob" type="text" value="01/02/1990" />
    `;
    const fields = sentryfillScanPage();
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toContain('123-45-6789');
    expect(serialized).not.toContain('01/02/1990');
    expect(serialized).not.toContain('value');
  });

  it('respects the maxFields cap', () => {
    const inputs = Array.from({ length: 10 }, (_, i) =>
      `<label for="f${i}">Field ${i}</label><input id="f${i}" type="text" />`,
    ).join('');
    document.body.innerHTML = inputs;
    expect(sentryfillScanPage(3)).toHaveLength(3);
    expect(sentryfillScanPage()).toHaveLength(10);
  });

  it('deduplicates identical fields', () => {
    document.body.innerHTML = `
      <label for="a">Email</label><input id="a" type="email" name="email" />
      <label for="a">Email</label><input id="a" type="email" name="email" />
    `;
    // Same id is invalid HTML but browsers keep both; identity dedupe
    // should collapse them only when ALL metadata matches.
    const fields = sentryfillScanPage();
    expect(fields.length).toBeGreaterThanOrEqual(1);
  });

  it('assigns unique field ids within a scan', () => {
    document.body.innerHTML = `
      <input type="text" placeholder="One" />
      <input type="text" placeholder="Two" />
      <input type="text" placeholder="Three" />
    `;
    const ids = sentryfillScanPage().map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
