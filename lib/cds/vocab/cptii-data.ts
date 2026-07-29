import type { VocabEntry } from "./types";

// Small curated bundled subset of CPT-II Category II codes — the
// documentation-tracking codes quality-measure suggests, scoped to a
// handful of common HEDIS-style measures. Not a licensed full code set,
// same spirit as the ICD-10-CM subset in icd10-data.ts.
export const CPTII_ENTRIES: VocabEntry[] = [
  { code: "3044F", description: "Most recent hemoglobin A1c level less than 7.0%", system: "CPT-II", meta: { keywords: ["a1c", "diabetes", "hemoglobin", "well controlled"] } },
  { code: "3051F", description: "Most recent hemoglobin A1c level 7.0% to 9.0%", system: "CPT-II", meta: { keywords: ["a1c", "diabetes", "hemoglobin"] } },
  { code: "3052F", description: "Most recent hemoglobin A1c level greater than 9.0%", system: "CPT-II", meta: { keywords: ["a1c", "diabetes", "hemoglobin", "poorly controlled"] } },
  { code: "2022F", description: "Tobacco use assessed", system: "CPT-II", meta: { keywords: ["tobacco", "smoking", "screening"] } },
  { code: "3074F", description: "Most recent systolic blood pressure less than 130 mm Hg", system: "CPT-II", meta: { keywords: ["blood pressure", "hypertension", "systolic"] } },
  { code: "3078F", description: "Most recent LDL-cholesterol less than 100 mg/dL", system: "CPT-II", meta: { keywords: ["ldl", "cholesterol", "lipid"] } },
];
