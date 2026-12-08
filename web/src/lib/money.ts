/**
 * Rupees and paise (stage 6, and the money goals of stages 7–8). Amounts are stored as whole paise; people
 * read and type rupees with Indian digit grouping ("₹1,25,000"). Pure string arithmetic: no floating point,
 * no Intl differences between servers and browsers.
 */

/** The largest price an item can have: 10,00,00,000 paise, ₹1,00,00,000 (stage 6 contract). */
export const MAX_PAISE = 1_000_000_000;

/** "1250000" → "12,50,000": the last three digits, then groups of two (the Indian system). */
export function groupIndian(digits: string): string {
  const clean = digits.replace(/^0+(?=\d)/, '');
  if (clean.length <= 3) return clean;
  const last3 = clean.slice(-3);
  const rest = clean.slice(0, -3);
  const groups: string[] = [];
  for (let end = rest.length; end > 0; end -= 2) groups.unshift(rest.slice(Math.max(0, end - 2), end));
  return `${groups.join(',')},${last3}`;
}

/** 12500000 → "₹1,25,000"; 49950 → "₹499.50". Paise show only when there are some. */
export function formatRupees(paise: number): string {
  if (!Number.isFinite(paise)) return '';
  const whole = Math.round(Math.abs(paise));
  const rupees = Math.floor(whole / 100);
  const rest = whole % 100;
  const sign = paise < 0 ? '−' : '';
  return `${sign}₹${groupIndian(String(rupees))}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

/** For an edit field: 12500000 → "125000", 49950 → "499.50", null → "". */
export function paiseToRupeesInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return '';
  const whole = Math.round(paise);
  const rupees = Math.floor(whole / 100);
  const rest = whole % 100;
  return rest ? `${rupees}.${String(rest).padStart(2, '0')}` : String(rupees);
}

export type PaiseResult = { ok: true; paise: number | null } | { ok: false; error: string };

/**
 * What someone typed in rupees → whole paise. Accepts "2,500", "₹ 2500", "Rs. 2499.5", "2499.50"; an empty field
 * is no price (null). Refuses negatives, more than two decimals and anything over ₹1,00,00,000.
 */
export function rupeesToPaise(text: string): PaiseResult {
  const cleaned = text
    .trim()
    .replace(/^(₹|rs\.?|inr)\s*/i, '')
    .replace(/[\s,]/g, '');
  if (!cleaned) return { ok: true, paise: null };
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match || (!match[1] && !match[2])) {
    return { ok: false, error: 'Please enter an amount in rupees, like 2,500 or 2499.50.' };
  }
  const rupees = match[1] ? match[1].replace(/^0+(?=\d)/, '') : '0';
  if (rupees.length > 9) return { ok: false, error: `Please keep the price up to ${formatRupees(MAX_PAISE)}.` };
  const paise = Number(rupees) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  if (paise > MAX_PAISE) return { ok: false, error: `Please keep the price up to ${formatRupees(MAX_PAISE)}.` };
  return { ok: true, paise };
}
