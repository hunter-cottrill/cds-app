import type { VimSDK } from "@vimconnect/app-sdk";
import { CDS_WRITEBACK_FIELD_ALLOWLIST } from "./writebackAllowlist";
import type { WritebackTarget } from "./types";

export interface CategoryWritability {
  available: boolean;
  reason?: string;
}

// Task 9: whether a category's writeback target is actually usable right
// now, driven off the real getCapability('update') check — not just "this
// build knows how to write this kind."
//
// getCapability on sdk.ehr.context.encounter is entity-scoped, not
// field-scoped — confirmed against the real ContextWriteback<T> type, which
// takes no `fields` option (only requestPermission does). Every kind here
// writes to the `encounter` entity, so this is the same underlying check
// regardless of which field the kind targets; it can't distinguish
// "diagnoses works but procedureCodes doesn't" — that granularity only
// surfaces via a live requestPermission/update attempt (confirmed via a
// real INVALID_FIELDS error during M3, where getCapability had already
// reported the entity as available).
export function checkCategoryWritability(
  sdk: VimSDK | null,
  kind: WritebackTarget["kind"] | undefined
): CategoryWritability {
  if (!kind) {
    return { available: false, reason: "This category is informational only — no writeback in this build." };
  }
  if (!sdk) {
    return { available: false, reason: "Not connected." };
  }
  if (!CDS_WRITEBACK_FIELD_ALLOWLIST[kind]) {
    return { available: false, reason: "Writeback target not in the allow-list." };
  }

  // encounter.procedureCodes writes through the Entity API's
  // updateProcedureCodes — a different mechanism from context.encounter's
  // update(), with no capability-check method of its own (confirmed:
  // EncounterApi only exposes updateProcedureCodes/getProcedureCodes, no
  // getCapability). There's no proactive signal to check here; treat it as
  // available and let the real write attempt's error handling be the actual
  // gate (ENTITY_NOT_IN_CONTEXT / OPERATION_NOT_CONFIGURED / etc.).
  if (kind === "encounter.procedureCodes") {
    return { available: true };
  }

  const capability = sdk.ehr.context.encounter.getCapability("update");
  return capability.available
    ? { available: true }
    : { available: false, reason: capability.reason ?? "Writeback isn't configured for this EHR." };
}
