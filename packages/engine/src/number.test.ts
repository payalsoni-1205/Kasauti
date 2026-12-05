import { describe, it, expect } from "vitest";
import { parseIndianNumber } from "./number";

describe("parseIndianNumber: accepts", () => {
  const good: [string, number][] = [
    ["15", 15],
    ["15.5", 15.5],
    ["1,000", 1000],
    ["14,100", 14100],
    ["1,41,000", 141000],
    ["12,34,56,789", 123456789],
    ["141000", 141000],
    ["१४१०००", 141000],
    ["१,४१,०००", 141000],
    ["१५.५", 15.5],
    ["₹1,41,000", 141000],
    ["  916  ", 916],
  ];
  for (const [input, expected] of good) {
    it(`"${input}" -> ${expected}`, () => {
      const r = parseIndianNumber(input);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value).toBe(expected);
    });
  }
});

describe("parseIndianNumber: rejects", () => {
  const bad = [
    "",
    "   ",
    "1,4,1000",   // wrong grouping
    "141,000",    // Western grouping, not Indian
    "1,41,00",    // last group must be 3 digits
    "१4१000",     // mixed scripts
    "15.5.5",     // two decimal points
    "15.",        // nothing after the point
    "-15",        // negative
    "15g",        // unit stuck to number
    "fifteen",
    "1 41 000",   // spaces inside
  ];
  for (const input of bad) {
    it(`"${input}" is rejected`, () => {
      expect(parseIndianNumber(input).ok).toBe(false);
    });
  }
});