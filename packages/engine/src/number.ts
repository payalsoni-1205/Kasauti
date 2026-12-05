// Reads a number that a person typed (or that came from voice/photo)
// and turns it into a value the engine can trust.
// Rule: if the input is ambiguous or malformed, return an error. Never guess.

export type ParseResult =
  | { ok: true; value: number; normalized: string }
  | { ok: false; error: string };

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

// Indian grouping: last group has 3 digits, earlier groups have 2,
// first group has 1 or 2. Examples: 1,000  14,100  1,41,000  12,34,56,789
const INDIAN_GROUPED = /^\d{1,2}(,\d{2})*,\d{3}$/;
const PLAIN = /^\d+$/;

export function parseIndianNumber(input: string): ParseResult {
  if (typeof input !== "string") {
    return { ok: false, error: "Input is not text" };
  }

  let text = input.trim();
  if (text.startsWith("₹")) text = text.slice(1).trim();

  if (text === "") {
    return { ok: false, error: "Empty number" };
  }

  const hasLatin = /[0-9]/.test(text);
  const hasDevanagari = /[०-९]/.test(text);
  if (hasLatin && hasDevanagari) {
    return { ok: false, error: "Mixed Latin and Devanagari digits" };
  }

  // Convert Devanagari digits to Latin digits
  text = text.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));

  // Split into whole part and decimal part
  const parts = text.split(".");
  if (parts.length > 2) {
    return { ok: false, error: "More than one decimal point" };
  }
  const [whole, fraction] = parts;

  if (fraction !== undefined && !/^\d+$/.test(fraction)) {
    return { ok: false, error: "Invalid digits after decimal point" };
  }

  if (whole.includes(",")) {
    if (!INDIAN_GROUPED.test(whole)) {
      return { ok: false, error: "Commas are not in Indian grouping (e.g. 1,41,000)" };
    }
  } else if (!PLAIN.test(whole)) {
    return { ok: false, error: "Not a valid number" };
  }

  const normalized = whole.replace(/,/g, "") + (fraction !== undefined ? "." + fraction : "");
  const value = Number(normalized);

  if (!Number.isFinite(value)) {
    return { ok: false, error: "Number is too large" };
  }

  return { ok: true, value, normalized };
}