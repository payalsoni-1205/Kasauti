// The shape of everything the engine is allowed to calculate with.
// Rule: the engine only accepts values that a person has CONFIRMED.
// If a value is edited after confirmation, the confirmation is cleared.

import { z } from "zod";
import { parseIndianNumber } from "./number";

// ---------- Confirmation record ----------

export const ConfirmationSchema = z.object({
  by: z.enum(["family", "jeweller"]),
  at: z.string().min(1), // time of confirmation (ISO text)
  source: z.enum(["typed", "voice", "photo"]),
});
export type Confirmation = z.infer<typeof ConfirmationSchema>;

// ---------- A single number the person entered ----------
// raw   = exactly what was typed or heard, e.g. "1,41,000"
// value = the number read from raw, e.g. 141000
// confirmation = null until a person confirms it

export const NumFieldSchema = z.object({
  raw: z.string(),
  value: z.number(),
  confirmation: ConfirmationSchema.nullable(),
});
export type NumField = z.infer<typeof NumFieldSchema>;

// ---------- A choice the person made (e.g. rate basis) ----------

function choiceField<T extends [string, ...string[]]>(options: T) {
  return z.object({
    value: z.enum(options),
    confirmation: ConfirmationSchema.nullable(),
  });
}

// ---------- The full engine input ----------

export const RateSchema = z.object({
  perGram: NumFieldSchema,
  // Is the rate per gram of jewellery, or per gram of pure gold?
  // Mixing these up changes the golden case by ₹47,376, so it must be explicit.
  basis: choiceField(["jewellery_gram", "pure_gold_gram"]),
});

export const OldPieceSchema = z.object({
  id: z.string().min(1),
  weightGrams: NumFieldSchema,
  purity: NumFieldSchema, // parts per 1000, e.g. 916 = 22 carat
  deductionPercent: NumFieldSchema,
});

export const NewGoldSchema = z.object({
  weightGrams: NumFieldSchema,
  purity: NumFieldSchema,
  makingCharge: z.object({
    kind: choiceField(["percent", "per_gram"]),
    amount: NumFieldSchema,
  }),
  gstPercent: NumFieldSchema,
});

export const EngineInputSchema = z.object({
  rate: RateSchema,
  oldPieces: z.array(OldPieceSchema).min(1),
  newGold: NewGoldSchema,
});
export type EngineInput = z.infer<typeof EngineInputSchema>;

// ---------- Helpers for the entry screen ----------

/** Person edits a value: store the new text and CLEAR the confirmation. */
export function editField(newRaw: string): { ok: true; field: NumField } | { ok: false; error: string } {
  const parsed = parseIndianNumber(newRaw);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, field: { raw: newRaw, value: parsed.value, confirmation: null } };
}

/** Person confirms a value. */
export function confirmField(field: NumField, confirmation: Confirmation): NumField {
  return { ...field, confirmation };
}

// ---------- The validator: the gate in front of the engine ----------

type Range = { min: number; max: number; minExclusive?: boolean };

const RANGES = {
  rate: { min: 0, max: 10_00_000, minExclusive: true },
  weight: { min: 0, max: 10_000, minExclusive: true },
  purity: { min: 0, max: 1000, minExclusive: true },
  percent: { min: 0, max: 100 },
  making: { min: 0, max: 10_00_000 },
} satisfies Record<string, Range>;

export type ValidationResult =
  | { ok: true; input: EngineInput }
  | { ok: false; errors: string[] };

export function validateEngineInput(data: unknown): ValidationResult {
  // 1. Is the shape right? (all fields present, right types)
  const shape = EngineInputSchema.safeParse(data);
  if (!shape.success) {
    return {
      ok: false,
      errors: shape.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }
  const input = shape.data;
  const errors: string[] = [];

  // 2. Every number: confirmed, matches what was typed, within a sensible range
  const numbers: [string, NumField, Range][] = [
    ["rate.perGram", input.rate.perGram, RANGES.rate],
    ["newGold.weightGrams", input.newGold.weightGrams, RANGES.weight],
    ["newGold.purity", input.newGold.purity, RANGES.purity],
    ["newGold.makingCharge.amount", input.newGold.makingCharge.amount,
      input.newGold.makingCharge.kind.value === "percent" ? RANGES.percent : RANGES.making],
    ["newGold.gstPercent", input.newGold.gstPercent, RANGES.percent],
  ];
  input.oldPieces.forEach((p, i) => {
    numbers.push([`oldPieces[${i}].weightGrams`, p.weightGrams, RANGES.weight]);
    numbers.push([`oldPieces[${i}].purity`, p.purity, RANGES.purity]);
    numbers.push([`oldPieces[${i}].deductionPercent`, p.deductionPercent, RANGES.percent]);
  });

  for (const [path, field, range] of numbers) {
    if (field.confirmation === null) {
      errors.push(`${path}: not confirmed`);
      continue;
    }
    const parsed = parseIndianNumber(field.raw);
    if (!parsed.ok) {
      errors.push(`${path}: "${field.raw}" ${parsed.error}`);
      continue;
    }
    if (parsed.value !== field.value) {
      errors.push(`${path}: shown "${field.raw}" does not match value ${field.value}`);
      continue;
    }
    const tooLow = range.minExclusive ? field.value <= range.min : field.value < range.min;
    if (tooLow || field.value > range.max) {
      errors.push(`${path}: ${field.value} is outside allowed range`);
    }
  }

  // 3. Every choice: confirmed
  const choices: [string, { confirmation: Confirmation | null }][] = [
    ["rate.basis", input.rate.basis],
    ["newGold.makingCharge.kind", input.newGold.makingCharge.kind],
  ];
  for (const [path, field] of choices) {
    if (field.confirmation === null) errors.push(`${path}: not confirmed`);
  }

  // 4. Old piece IDs must be unique
  const ids = input.oldPieces.map((p) => p.id);
  if (new Set(ids).size !== ids.length) errors.push("oldPieces: duplicate piece id");

  return errors.length ? { ok: false, errors } : { ok: true, input };
}