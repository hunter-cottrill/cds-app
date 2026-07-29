import { icd10Vocabulary } from "../vocab/icd10";
import type { InsightModule } from "./types";
import type { ModuleContext } from "./types";

// Module 7b — HCC recapture: a condition is on the patient's problem list
// (an EHR-authoritative source, not LLM-selected) but hasn't been re-coded
// on this encounter. Narrowed from the original plan: meds and prior
// encounters aren't readable at all (confirmed against the real Entity API
// surface), so evidence here is problem-list-only. Filtered through the
// curated hcc-flagged subset of icd10-data.ts — both to scope this to
// risk-adjustment-relevant conditions (not every stale problem) and, as a
// side effect, to guarantee every candidate code already resolves via this
// vocabulary's own lookup(), since it's the same curated set.
function recaptureCandidates(ctx: ModuleContext) {
  return ctx.problems
    .filter((code) => !ctx.existingDiagnoses.includes(code))
    .map((code) => ({ code, entry: icd10Vocabulary.lookup(code) }))
    .filter((candidate): candidate is { code: string; entry: NonNullable<typeof candidate.entry> } =>
      Boolean(candidate.entry?.meta?.hcc)
    );
}

export const suspectConditionModule: InsightModule = {
  id: "suspect-condition",
  enabled: true,
  title: "Suspect conditions (recapture)",
  vocabulary: "ICD-10-CM",
  writeback: { kind: "encounter.diagnoses", mode: "append" },
  llmRole: "map-explain",

  trigger(ctx) {
    return recaptureCandidates(ctx).length > 0;
  },

  detectCandidates(ctx) {
    return recaptureCandidates(ctx).map(({ code, entry }) => ({
      code,
      evidence: [`${entry.description} is on the problem list but not coded this encounter`],
    }));
  },

  triggerReason() {
    return "A risk-adjustment-relevant condition is on the problem list but not coded this encounter";
  },
};
