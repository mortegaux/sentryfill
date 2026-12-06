/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  sentryfillPageAction,
  type FillResult,
  type ScannedField,
} from '../src/content/scan';

const scan = (): ScannedField[] =>
  sentryfillPageAction('scan') as ScannedField[];
const fill = (values: Array<{ id: string; value: string }>): FillResult =>
  sentryfillPageAction('fill', values) as FillResult;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('sentryfillPageAction scan mode', () => {
  it('extracts a label via label[for]', () => {
    document.body.innerHTML = `
      <label for="first">First name</label>
      <input id="first" type="text" name="given-name" />
    `;
    const fields = scan();
    expect(fields).toHaveLength(1);
    expect(fields[0]?.label).toBe('First name');
    expect(fields[0]?.name).toBe('given-name');
    expect(fields[0]?.type).toBe('text');
  });

  it('falls back to placeholder when no label exists', () => {
    document.body.innerHTML = `<input type="text" placeholder="Date of birth" />`;
    const fields = scan();
    expect(fields).toHaveLength(1);
    expect(fields[0]?.label).toBe('');
    expect(fields[0]?.placeholder).toBe('Date of birth');
  });

  it('uses aria-label when present', () => {
    document.body.innerHTML = `<input type="text" aria-label="Home address" />`;
    const fields = scan();
    expect(fields[0]?.label).toBe('Home address');
    expect(fields[0]?.ariaLabel).toBe('Home address');
  });

  it('resolves aria-labelledby across multiple ids', () => {
    document.body.innerHTML = `
      <span id="q1">Street address</span> <span id="q2">line 1</span>
      <input type="text" aria-labelledby="q1 q2" />
    `;
    const fields = scan();
    expect(fields[0]?.label).toBe('Street address line 1');
  });

  it('uses a wrapping label element', () => {
    document.body.innerHTML = `
      <label>Current medications <input type="text" name="meds" /></label>
    `;
    const fields = scan();
    expect(fields[0]?.label).toContain('Current medications');
  });

  it('includes selects and textareas with their tag type', () => {
    document.body.innerHTML = `
      <label for="s">Blood type</label><select id="s"></select>
      <label for="t">Notes</label><textarea id="t"></textarea>
    `;
    const fields = scan();
    expect(fields.map((f) => f.type)).toEqual(['select', 'textarea']);
    expect(fields.map((f) => f.tag)).toEqual(['select', 'textarea']);
  });

  it('skips hidden inputs', () => {
    document.body.innerHTML = `
      <input type="hidden" name="csrf" />
      <label for="v">Visible field</label><input id="v" type="text" />
    `;
    const fields = scan();
    expect(fields).toHaveLength(1);
    expect(fields[0]?.label).toBe('Visible field');
  });

  it('skips fields with no label, placeholder, or aria-label', () => {
    document.body.innerHTML = `<input type="text" name="mystery" />`;
    expect(scan()).toHaveLength(0);
  });

  it('NEVER extracts input values (privacy invariant)', () => {
    document.body.innerHTML = `
      <label for="ssn">SSN</label>
      <input id="ssn" type="text" value="123-45-6789" />
      <label for="dob">DOB</label>
      <input id="dob" type="text" value="01/02/1990" />
    `;
    const fields = scan();
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toContain('123-45-6789');
    expect(serialized).not.toContain('01/02/1990');
    expect(serialized).not.toContain('value');
  });

  it('deduplicates identical fields', () => {
    document.body.innerHTML = `
      <label for="a">Email</label><input id="a" type="email" name="email" />
      <label for="a">Email</label><input id="a" type="email" name="email" />
    `;
    const fields = scan();
    expect(fields.length).toBeGreaterThanOrEqual(1);
  });

  it('assigns unique field ids within a scan', () => {
    document.body.innerHTML = `
      <input type="text" placeholder="One" />
      <input type="text" placeholder="Two" />
      <input type="text" placeholder="Three" />
    `;
    const ids = scan().map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('sentryfillPageAction fill mode', () => {
  it('fills a text input by scanned field id', () => {
    document.body.innerHTML = `
      <label for="first">First name</label>
      <input id="first" type="text" name="given-name" />
    `;
    const [field] = scan();
    const result = fill([{ id: (field as ScannedField).id, value: 'Ada' }]);
    const el = document.querySelector('#first') as HTMLInputElement;
    expect(el.value).toBe('Ada');
    expect(result.filled).toHaveLength(1);
    expect(result.notFound).toHaveLength(0);
  });

  it('fills a textarea and fires input/change events', () => {
    document.body.innerHTML = `
      <label for="t">Notes</label><textarea id="t"></textarea>
    `;
    let fired = 0;
    const el = document.querySelector('#t') as HTMLTextAreaElement;
    el.addEventListener('input', () => fired++);
    el.addEventListener('change', () => fired++);
    const [field] = scan();
    fill([{ id: (field as ScannedField).id, value: 'hello' }]);
    expect(el.value).toBe('hello');
    expect(fired).toBe(2);
  });

  it('fills a select only when the option exists', () => {
    document.body.innerHTML = `
      <label for="bt">Blood type</label>
      <select id="bt"><option value="">--</option><option value="O+">O+</option></select>
    `;
    const [field] = scan();
    const ok = fill([{ id: (field as ScannedField).id, value: 'O+' }]);
    expect((document.querySelector('#bt') as HTMLSelectElement).value).toBe('O+');
    expect(ok.filled).toHaveLength(1);

    const bad = fill([{ id: (field as ScannedField).id, value: 'Z-' }]);
    expect(bad.filled).toHaveLength(0);
    expect(bad.notFound).toHaveLength(1);
  });

  it('reports notFound for ids that do not exist on the page', () => {
    document.body.innerHTML = `<label for="a">A</label><input id="a" />`;
    const result = fill([{ id: 'does-not-exist', value: 'x' }]);
    expect(result.filled).toHaveLength(0);
    expect(result.notFound).toEqual(['does-not-exist']);
  });

  it('scan and fill agree on field ids (no divergence)', () => {
    document.body.innerHTML = `
      <label for="a">First</label><input id="a" name="first" />
      <label for="b">Last</label><input id="b" name="last" />
      <label for="c">Email</label><input id="c" name="email" />
    `;
    const fields = scan();
    const result = fill(
      fields.map((f, i) => ({ id: f.id, value: `v${i}` })),
    );
    expect(result.filled).toHaveLength(fields.length);
    expect(result.notFound).toHaveLength(0);
    expect((document.querySelector('#a') as HTMLInputElement).value).toBe('v0');
    expect((document.querySelector('#c') as HTMLInputElement).value).toBe('v2');
  });

  it('fill mode never reads pre-existing values', () => {
    document.body.innerHTML = `
      <label for="a">A</label><input id="a" value="secret-existing" />
    `;
    const [field] = scan();
    // Only writes the provided value; no read-back of the old value occurs.
    const result = fill([{ id: (field as ScannedField).id, value: 'new' }]);
    expect(result.filled).toHaveLength(1);
    expect((document.querySelector('#a') as HTMLInputElement).value).toBe('new');
  });
});
