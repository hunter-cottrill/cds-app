// Shared data contracts for the CDS engine, used by the Worker (producer),
// the /api/cds/evaluate backend (ranker), and the UI (consumer + writeback).
// Only "diagnosis-gap" is enabled in this build; the remaining categories
// from the CDS plan are declared so the payload shape doesn't need to change
// when they're turned on later.
export type InsightCategory =
  | "diagnosis-gap"
  | "suspect-condition"
  | "quality-measure"
  | "problem-reconcile"
  | "lab-driven-suspect"
  | "med-safety";

export type EvidenceStrength = "confirmed-data" | "inferred";

export type WritebackTarget = {
  kind: "encounter.diagnoses" | "encounter.procedureCodes";
  mode: "append";
};

export type Suggestion = {
  id: string;
  category: InsightCategory;
  code: string;
  system: string;
  display: string;
  rationale: string;
  confidence: "high" | "medium" | "low";
  evidenceStrength: EvidenceStrength;
  supportingEvidence: string[];
  writeback: WritebackTarget | null;
  source: "llm" | "manual" | "engine";
};

export type CategoryGroup = {
  category: InsightCategory;
  title: string;
  triggerReason: string;
  suggestions: Suggestion[];
};

export type CdsPayload = {
  findingId: string;
  encounterId: string;
  generatedAt: string;
  groups: CategoryGroup[];
  status: "suggested" | "partially-written" | "dismissed";
};

export type LabResultInput = {
  loinc?: string;
  name?: string;
  value?: string;
  unit?: string;
  date?: string;
};

// A deterministically-detected candidate for a "map-explain" module — the
// module itself decides the code and cites its evidence in plain code, not
// an LLM call; the backend only validates the code against its vocabulary
// and asks the LLM to write a rationale + confidence, never to select.
export type DetectedCandidate = {
  code: string;
  evidence: string[];
};

export type EvaluateRequest = {
  encounterId: string;
  encounter: {
    chiefComplaint: string;
    subjective?: string;
    existingDiagnoses: string[];
    existingCpts: string[];
    dateOfService: string;
    isSigned: boolean;
  };
  patient: {
    problems: string[];
    medications: string[];
    allergies: string[];
    labs: LabResultInput[];
  };
  enabledCategories: InsightCategory[];
  // Present only for "map-explain" categories — see DetectedCandidate.
  detectedCandidates?: Partial<Record<InsightCategory, DetectedCandidate[]>>;
};

export type EvaluateResponse = {
  groups: CategoryGroup[];
};