import { LAB_THRESHOLD_RULES } from "./labThresholds";
import type { InsightModule } from "./types";

// Module 7c — an abnormal lab crosses a defined threshold with no
// corresponding diagnosis anywhere (this encounter or the problem list).
// Narrowed from the original plan: vitals-based thresholds (e.g. sustained
// elevated BP) are dropped — the SDK has no vitals read at all, only labs
// (confirmed against the real Entity API surface). Detection is a plain
// threshold check (see labThresholds.ts), not the LLM.
export const labDrivenSuspectModule: InsightModule = {
  id: "lab-driven-suspect",
  enabled: true,
  title: "Lab-driven suspects",
  vocabulary: "ICD-10-CM",
  writeback: { kind: "encounter.diagnoses", mode: "append" },
  llmRole: "map-explain",

  trigger(ctx) {
    return LAB_THRESHOLD_RULES.some((rule) => {
      const crossingLab = ctx.labs.find((lab) => rule.matchesLab(lab) && rule.crossesThreshold(lab));
      return Boolean(crossingLab) && !hasExistingDiagnosis(ctx, rule.suggestedCode);
    });
  },

  detectCandidates(ctx) {
    return LAB_THRESHOLD_RULES.flatMap((rule) => {
      const crossingLab = ctx.labs.find((lab) => rule.matchesLab(lab) && rule.crossesThreshold(lab));
      if (!crossingLab || hasExistingDiagnosis(ctx, rule.suggestedCode)) return [];
      return [{ code: rule.suggestedCode, evidence: [rule.evidenceLabel(crossingLab)] }];
    });
  },

  triggerReason() {
    return "A lab result crosses a threshold with no corresponding diagnosis on file";
  },
};

function hasExistingDiagnosis(ctx: { existingDiagnoses: string[]; problems: string[] }, code: string): boolean {
  return ctx.existingDiagnoses.includes(code) || ctx.problems.includes(code);
}
