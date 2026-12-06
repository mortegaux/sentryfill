/**
 * Page action, injected into the page via chrome.scripting.executeScript.
 *
 * HARD CONSTRAINT: this file must stay fully self-contained (no imports, no
 * module-scope references). Chrome serializes the function source at
 * injection time, so anything external would break in the page context.
 *
 * A single function serves both modes so scan and fill can never diverge:
 *   - mode 'scan': return field metadata (labels only; values never read).
 *   - mode 'fill': apply {id, value} pairs to matching fields.
 *
 * Privacy: scan never reads input values. Fill only WRITES values we already
 * hold locally; nothing is transmitted from this function.
 */

export interface ScannedField {
  /** Stable-within-scan identifier used to correlate mapping responses. */
  id: string;
  tag: 'input' | 'select' | 'textarea';
  type: string;
  name: string;
  label: string;
  placeholder: string;
  ariaLabel: string;
}

export interface FillRequest {
  id: string;
  value: string;
}

export interface FillResult {
  filled: string[];
  notFound: string[];
}

export type PageActionMode = 'scan' | 'fill';

export function sentryfillPageAction(
  mode: PageActionMode,
  values?: FillRequest[],
): ScannedField[] | FillResult {
  const maxFields = 200;

  const valueById = new Map<string, string>();
  if (mode === 'fill' && Array.isArray(values)) {
    for (const v of values) valueById.set(v.id, v.value);
  }

  // React/Vue-friendly value setter: use the native property setter so
  // framework state stays in sync, then fire input + change events.
  const setNativeValue = (
    el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
    value: string,
  ): void => {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const filled: string[] = [];
  const fields: ScannedField[] = [];
  const seen = new Set<string>();
  const candidates = document.querySelectorAll('input, select, textarea');

  candidates.forEach((el) => {
    if (fields.length >= maxFields) return;
    const input = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const tag = input.tagName.toLowerCase() as 'input' | 'select' | 'textarea';
    const type = (input.getAttribute('type') || tag).toLowerCase();
    if (type === 'hidden') return;

    // Label resolution order: aria-labelledby -> label[for] -> wrapping
    // <label> -> aria-label -> placeholder.
    let label = '';
    const labelledBy = input.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
        .filter(Boolean)
        .join(' ');
      if (text) label = text;
    }
    if (!label) {
      const id = input.getAttribute('id');
      if (id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (lbl?.textContent) label = lbl.textContent.trim();
      }
    }
    if (!label) {
      const wrapper = input.closest('label');
      if (wrapper?.textContent) label = wrapper.textContent.trim();
    }
    const ariaLabel = input.getAttribute('aria-label') ?? '';
    if (!label) label = ariaLabel;
    const placeholder = input.getAttribute('placeholder') ?? '';
    const name = input.getAttribute('name') ?? '';

    // Nothing human-readable to map on: skip the field entirely.
    if (!label && !placeholder && !ariaLabel) return;

    const identity = `${name}|${input.getAttribute('id') ?? ''}|${label}|${placeholder}|${ariaLabel}|${type}`;
    if (seen.has(identity)) return;
    seen.add(identity);

    const id = `f${fields.length}:${name || input.getAttribute('id') || label.slice(0, 32)}`;
    fields.push({ id, tag, type, name, label, placeholder, ariaLabel });

    if (mode === 'fill' && valueById.has(id)) {
      const value = valueById.get(id) as string;
      // Selects can only be filled with an existing option; skip otherwise.
      if (input instanceof HTMLSelectElement) {
        const hasOption = Array.from(input.options).some((o) => o.value === value);
        if (!hasOption) return;
      }
      setNativeValue(input, value);
      filled.push(id);
    }
  });

  if (mode === 'fill') {
    const notFound: string[] = [];
    for (const id of valueById.keys()) {
      if (!filled.includes(id)) notFound.push(id);
    }
    return { filled, notFound };
  }
  return fields;
}
