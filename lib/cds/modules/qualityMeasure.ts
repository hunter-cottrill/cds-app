import { QUALITY_MEASURE_RULES } from "./qualityMeasureRules";
import type { InsightModule } from "./types";

// Module 7a — deterministic quality-measure denominator/satisfaction check
// (see qualityMeasureRules.ts). Detection is code, not the LLM; the LLM's
// only job (llmRole: "map-explain") is to phrase a rationale/confidence for
// a code this module already picked. Writeback via updateProcedureCodes
// (Entity API), not the context-writeback ceremony diagnosis-gap uses.
export const qualityMeasureModule: InsightModule = {
  id: "quality-measure",
  enabled: true,
  title: "Quality measure gaps",
  vocabulary: "CPT-II",
  writeback: { kind: "encounter.procedureCodes", mode: "append" },
  llmRole: "map-explain",

  trigger(ctx) {
    return QUALITY_MEASURE_RULES.some((rule) => rule.inDenominator(ctx) && !rule.alreadySatisfied(ctx));
  },

  detectCandidates(ctx) {
    return QUALITY_MEASURE_RULES.filter((rule) => rule.inDenominator(ctx) && !rule.alreadySatisfied(ctx)).map(
      (rule) => ({
        code: rule.suggestedCode,
        evidence: [rule.evidenceLabel(ctx)],
      })
    );
  },

  triggerReason() {
    return "Patient falls in a quality measure denominator with documentation not yet on this encounter";
  },
};
