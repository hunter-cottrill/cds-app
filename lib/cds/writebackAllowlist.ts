// Defense-in-depth beyond the SDK's own permission gate — only field paths
// genuinely configured as writable on this EHR are ever eligible for a CDS
// writeback, confirmed via a real INVALID_FIELDS error during M3. Shared by
// the Worker's suggestWriteback fast path and the UI's confirm-selections
// ceremony so both enforce the exact same allow-list from one source.
export const CDS_WRITEBACK_FIELD_ALLOWLIST: Record<string, string[]> = {
  "encounter.diagnoses": ["diagnoses"],
  "encounter.procedureCodes": ["billingInformation.procedureCodes"],
};
