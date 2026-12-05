import { describe, it, expect } from "vitest";
import { validateEngineInput, editField, confirmField, type NumField } from "./schema";

const ok = { by: "family", at: "2026-12-05T18:00:00+05:30", source: "typed" } as const;

function num(raw: string, value: number): NumField {
  return { raw, value, confirmation: ok };
}

// Golden-style case (synthetic rate ₹14,100/g), everything confirmed
function goodInput() {
  return {
    rate: {
      perGram: num("14,100", 14100),
      basis: { value: "pure_gold_gram", confirmation: ok },
    },
    oldPieces: [
      { id: "bangles", weightGrams: num("30", 30), purity: num("833", 833), deductionPercent: num("2", 2) },
      { id: "chain", weightGrams: num("10", 10), purity: num("916", 916), deductionPercent: num("2", 2) },
    ],
    newGold: {
      weightGrams: num("40", 40),
      purity: num("916", 916),
      makingCharge: { kind: { value: "percent", confirmation: ok }, amount: num("12", 12) },
      gstPercent: num("3", 3),
    },
  };
}

describe("validateEngineInput", () => {
  it("accepts a fully confirmed input", () => {
    const r = validateEngineInput(goodInput());
    expect(r.ok).toBe(true);
  });

  it("rejects an unconfirmed number", () => {
    const input = goodInput();
    input.newGold.weightGrams.confirmation = null as any;
    const r = validateEngineInput(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain("newGold.weightGrams: not confirmed");
  });

  it("rejects an unconfirmed rate basis", () => {
    const input = goodInput();
    input.rate.basis.confirmation = null as any;
    const r = validateEngineInput(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain("rate.basis: not confirmed");
  });

  it("rejects when the shown text and the number disagree", () => {
    const input = goodInput();
    input.rate.perGram = num("14,100", 1410);
    expect(validateEngineInput(input).ok).toBe(false);
  });

  it("rejects malformed typed text", () => {
    const input = goodInput();
    input.rate.perGram = num("141,00", 14100);
    expect(validateEngineInput(input).ok).toBe(false);
  });

  it("rejects zero weight, purity above 1000 and deduction above 100%", () => {
    const input = goodInput();
    input.oldPieces[0].weightGrams = num("0", 0);
    input.oldPieces[0].purity = num("1200", 1200);
    input.oldPieces[0].deductionPercent = num("150", 150);
    const r = validateEngineInput(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBe(3);
  });

  it("rejects a missing field", () => {
    const input: any = goodInput();
    delete input.newGold.gstPercent;
    expect(validateEngineInput(input).ok).toBe(false);
  });

  it("rejects no old pieces", () => {
    const input = goodInput();
    input.oldPieces = [];
    expect(validateEngineInput(input).ok).toBe(false);
  });

  it("rejects duplicate piece ids", () => {
    const input = goodInput();
    input.oldPieces[1].id = "bangles";
    expect(validateEngineInput(input).ok).toBe(false);
  });

  it("rejects things that are not an input at all", () => {
    expect(validateEngineInput(null).ok).toBe(false);
    expect(validateEngineInput("hello").ok).toBe(false);
  });
});

describe("edit and confirm", () => {
  it("editing a value clears its confirmation", () => {
    const r = editField("15.5");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.field.value).toBe(15.5);
      expect(r.field.confirmation).toBeNull();
    }
  });

  it("an edited (unconfirmed) value is rejected until confirmed again", () => {
    const input = goodInput();
    const edited = editField("42");
    if (!edited.ok) throw new Error("edit failed");
    input.newGold.weightGrams = edited.field;
    expect(validateEngineInput(input).ok).toBe(false);

    input.newGold.weightGrams = confirmField(edited.field, ok);
    expect(validateEngineInput(input).ok).toBe(true);
  });

  it("editing to malformed text is refused", () => {
    expect(editField("1,4,1000").ok).toBe(false);
  });
});