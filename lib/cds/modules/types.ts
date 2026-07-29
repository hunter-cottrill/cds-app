import type { DetectedCandidate, InsightCategory, LabResultInput, WritebackTarget } from "../types";

// The context an InsightModule's deterministic trigger reasons over —
// assembled once per encounter by the Worker from context + Entity API
// reads, then shared across every enabled module.
export type ModuleContext = {
  chiefComplaint?: string;
  subjective?: string;
  existingDiagnoses: string[];
  existingCpts: string[];
  dateOfService?: string;
  isSigned: boolean;
  problems: string[];
  labs: LabResultInput[];
};

export type InsightModule = {
  id: InsightCategory;
  enabled: boolean;
  title: string;
  vocabulary: string;
  writeback: WritebackTarget | null;
  // "rank" modules (diagnosis-gap): retrieve a shortlist from free text and
  // let the LLM select from it. "map-explain" modules (quality-measure,
  // lab-driven-suspect, suspect-condition): the module already knows the
  // code(s) deterministically; the LLM only writes a rationale + confidence
  // for a candidate it did not choose.
  llmRole: "rank" | "map-explain";
  trigger(ctx: ModuleContext): boolean;
  triggerReason(ctx: ModuleContext): string;
  buildQuery?(ctx: ModuleContext): string;
  detectCandidates?(ctx: ModuleContext): DetectedCandidate[];
};
