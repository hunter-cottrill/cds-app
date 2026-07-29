import type { LabResultInput } from "../types";

// Deterministic lab-threshold rules, kept as plain code/config rather than
// left to the LLM (CDS plan guardrail: "deterministic evidence beats
// inference"). Small curated set, same spirit as the vocabulary subsets —
// illustrative common thresholds, not a clinically exhaustive rule set.
export type LabThresholdRule = {
  id: string;
  matchesLab(lab: LabResultInput): boolean;
  crossesThreshold(lab: LabResultInput): boolean;
  suggestedCode: string;
  evidenceLabel(lab: LabResultInput): string;
};

function parseNumeric(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export const LAB_THRESHOLD_RULES: LabThresholdRule[] = [
  {
    id: "a1c-diabetes",
    matchesLab: (lab) => lab.loinc === "4548-4" || /a1c|hemoglobin a1c/i.test(lab.name ?? ""),
    crossesThreshold: (lab) => (parseNumeric(lab.value) ?? -Infinity) >= 6.5,
    suggestedCode: "E11.9",
    evidenceLabel: (lab) => `A1c ${lab.value}${lab.unit ?? "%"} (${lab.date ?? "date unknown"})`,
  },
  {
    id: "creatinine-ckd",
    matchesLab: (lab) => lab.loinc === "2160-0" || /creatinine/i.test(lab.name ?? ""),
    crossesThreshold: (lab) => (parseNumeric(lab.value) ?? -Infinity) >= 1.5,
    suggestedCode: "N18.9",
    evidenceLabel: (lab) => `Creatinine ${lab.value} ${lab.unit ?? "mg/dL"} (${lab.date ?? "date unknown"})`,
  },
  {
    id: "tsh-hypothyroid",
    matchesLab: (lab) => lab.loinc === "3016-3" || /\btsh\b/i.test(lab.name ?? ""),
    crossesThreshold: (lab) => (parseNumeric(lab.value) ?? -Infinity) >= 5.0,
    suggestedCode: "E03.9",
    evidenceLabel: (lab) => `TSH ${lab.value} ${lab.unit ?? "mIU/L"} (${lab.date ?? "date unknown"})`,
  },
];
