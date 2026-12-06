/**
 * Page scanner, injected into the page via chrome.scripting.executeScript.
 *
 * HARD CONSTRAINT: this file must stay fully self-contained (no imports, no
 * module-scope references). Chrome serializes the function source at
 * injection time, so anything external would break in the page context.
 *
 * Privacy: extracts question/label metadata only. Input VALUES are never
 * read, stored, or transmitted.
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

export function sentryfillScanPage(maxFields = 200): ScannedField[] {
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

    fields.push({
      id: `f${fields.length}:${name || input.getAttribute('id') || label.slice(0, 32)}`,
      tag,
      type,
      name,
      label,
      placeholder,
      ariaLabel,
    });
  });

  return fields;
}
