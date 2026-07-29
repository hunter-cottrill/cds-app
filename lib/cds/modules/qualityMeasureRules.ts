import type { ModuleContext } from "./types";

// Deterministic quality-measure denominator/satisfaction rules — small
// curated HEDIS-style set, same "illustrative, not exhaustive" spirit as
// the vocabulary subsets. Kept as plain code, not LLM-inferred, per the
// same "deterministic evidence beats inference" guardrail as lab thresholds.
export type QualityMeasureRule = {
  id: string;
  title: string;
  inDenominator(ctx: ModuleContext): boolean;
  alreadySatisfied(ctx: ModuleContext): boolean;
  suggestedCode: string;
  evidenceLabel(ctx: ModuleContext): string;
};

const DIABETES_CODES = ["E11.9", "E11.22"];
const DIABETES_A1C_CPT_CODES = ["3044F", "3051F", "3052F"];

export const QUALITY_MEASURE_RULES: QualityMeasureRule[] = [
  {
    id: "diabetes-a1c-documentation",
    title: "Diabetes: HbA1c documentation",
    inDenominator: (ctx) =>
      ctx.problems.some((code) => DIABETES_CODES.includes(code)) ||
      ctx.existingDiagnoses.some((code) => DIABETES_CODES.includes(code)),
    alreadySatisfied: (ctx) => ctx.existingCpts.some((code) => DIABETES_A1C_CPT_CODES.includes(code)),
    suggestedCode: "3044F",
    evidenceLabel: () =>
      "Diabetes on problem list or this encounter's diagnoses; no HbA1c CPT-II code documented this encounter",
  },
  {
    id: "tobacco-screening",
    title: "Tobacco use screening",
    inDenominator: () => true,
    alreadySatisfied: (ctx) => ctx.existingCpts.includes("2022F"),
    suggestedCode: "2022F",
    evidenceLabel: () => "No tobacco-use screening CPT-II code documented this encounter",
  },
];
