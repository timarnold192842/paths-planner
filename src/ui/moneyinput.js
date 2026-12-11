// Dollar amounts typed into a text box: "$1,234.50", "1234.5", "(500)", "-2,000", "1.5k" or "2m" all work.

// A number, null for an empty box, or undefined when the text isn't an amount.
export function parseMoney(text) {
  let t = String(text ?? '').trim();
  if (t === '') return null;
  let sign = 1;
  if (/^\(.*\)$/.test(t)) { sign = -1; t = t.slice(1, -1); }
  t = t.replace(/[$,\s_]/g, '');
  if (t.startsWith('-')) { sign = -sign; t = t.slice(1); }
  else if (t.startsWith('+')) t = t.slice(1);
  let scale = 1;
  const suffix = /[kmb]$/i.exec(t);
  if (suffix) { scale = { k: 1e3, m: 1e6, b: 1e9 }[suffix[0].toLowerCase()]; t = t.slice(0, -1); }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
  return sign * Number(t) * scale;
}

// "$1,234" or "$1,234.50" ("-$1,234" when negative); empty for no value.
export function formatMoneyInput(v) {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '';
  const n = Number(v);
  const whole = Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 && Number.isInteger(Math.round(n * 100) / 100);
  const body = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 4 });
  return `${n < 0 ? '-' : ''}$${body}`;
}

// What to show while editing: just the number, no symbols or commas.
export const editMoneyInput = v => (v == null || v === '' ? '' : String(v));
