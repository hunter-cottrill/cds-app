"use client";

import { useMemo, useState } from "react";
import type { Encounter, VimSDK } from "@vimconnect/app-sdk";
import { isSdkErrorCode } from "@/lib/vim/sdk-error";
import type { WriteStatus } from "@/lib/vim/writeback";
import { getModule } from "@/lib/cds/modules/registry";
import type { CdsPayload, InsightCategory, Suggestion } from "@/lib/cds/types";
import type { VocabEntry } from "@/lib/cds/vocab/types";
import { CDS_WRITEBACK_FIELD_ALLOWLIST } from "@/lib/cds/writebackAllowlist";
import { checkCategoryWritability, type CategoryWritability } from "@/lib/cds/capability";

// Task 3/5/6: selection state for the CDS suggestions panel, the manual
// vocabulary lookup, and the confirm-selections writeback ceremony. The
// caller (CdsSuggestionsPanel) is remounted via a `key={cdsPayload.findingId}`
// whenever a new CDS payload arrives, which resets every useState below for
// free — no manual reset effect needed.
export function useCdsWriteback(
  sdk: VimSDK | null,
  cdsPayload: CdsPayload | null,
  logWrite: (label: string, payload: unknown) => void
) {
  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState<Set<string>>(new Set());
  const [writtenSuggestionIds, setWrittenSuggestionIds] = useState<Set<string>>(new Set());
  const [cdsWriteStatus, setCdsWriteStatus] = useState<WriteStatus>("idle");
  const [cdsWriteMessage, setCdsWriteMessage] = useState<string | null>(null);

  // Task 6: manual vocabulary lookup per category — the fallback when the
  // auto-suggested shortlist is missing or insufficient. Manually-added
  // suggestions join the same selection/writeback flow as LLM suggestions.
  const [manualSuggestionsByCategory, setManualSuggestionsByCategory] = useState<
    Record<string, Suggestion[]>
  >({});
  const [manualLookupOpenCategory, setManualLookupOpenCategory] = useState<InsightCategory | null>(
    null
  );
  const [manualLookupQuery, setManualLookupQuery] = useState("");
  const [manualLookupResults, setManualLookupResults] = useState<VocabEntry[]>([]);
  const [manualLookupStatus, setManualLookupStatus] = useState<"idle" | "loading" | "error">(
    "idle"
  );

  // Task 9: per-category writability, driven off the real getCapability
  // check — not just "this build knows how to write this kind." Read-only
  // categories still show their suggestions; selection and the manual
  // lookup entry point are disabled for them in the UI.
  const categoryWritability = useMemo(() => {
    const result: Record<string, CategoryWritability> = {};
    for (const group of cdsPayload?.groups ?? []) {
      const kind = getModule(group.category)?.writeback?.kind;
      result[group.category] = checkCategoryWritability(sdk, kind);
    }
    return result;
  }, [sdk, cdsPayload]);

  function toggleSuggestionSelection(id: string) {
    setSelectedSuggestionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Task 6: manual vocabulary lookup — the fallback when the auto-suggested
  // shortlist is missing or insufficient. No free-text: every result comes
  // from GET /api/vocab/search, which only ever returns real vocabulary
  // entries for the requested system.
  function openManualLookup(category: InsightCategory) {
    setManualLookupOpenCategory(category);
    setManualLookupQuery("");
    setManualLookupResults([]);
    setManualLookupStatus("idle");
  }

  function closeManualLookup() {
    setManualLookupOpenCategory(null);
  }

  async function searchManualLookup(category: InsightCategory, query: string) {
    setManualLookupQuery(query);
    const insightModule = getModule(category);
    if (!insightModule || !query.trim()) {
      setManualLookupResults([]);
      return;
    }

    setManualLookupStatus("loading");
    try {
      const response = await fetch(
        `/api/vocab/search?system=${encodeURIComponent(insightModule.vocabulary)}&q=${encodeURIComponent(query)}`
      );
      if (!response.ok) {
        setManualLookupStatus("error");
        return;
      }
      const data: { results: VocabEntry[] } = await response.json();
      setManualLookupResults(data.results);
      setManualLookupStatus("idle");
    } catch {
      setManualLookupStatus("error");
    }
  }

  function addManualSuggestion(category: InsightCategory, entry: VocabEntry) {
    const insightModule = getModule(category);
    const id = `manual-${category}-${entry.code}`;

    const suggestion: Suggestion = {
      id,
      category,
      code: entry.code,
      system: entry.system,
      display: entry.description,
      rationale: "Manually selected by provider from the vocabulary lookup.",
      confidence: "high",
      evidenceStrength: "confirmed-data",
      supportingEvidence: [],
      writeback: insightModule?.writeback ?? null,
      source: "manual",
    };

    setManualSuggestionsByCategory((prev) => {
      const existing = prev[category] ?? [];
      if (existing.some((s) => s.id === id)) return prev; // already added
      return { ...prev, [category]: [...existing, suggestion] };
    });
    setSelectedSuggestionIds((prev) => new Set(prev).add(id));
    setManualLookupOpenCategory(null);
  }

  function recordCdsWriteError(label: string, error: unknown) {
    const errorPayload = {
      code: (error as { code?: unknown })?.code,
      message: error instanceof Error ? error.message : String(error),
    };
    console.log(`[payload] ${label}`, errorPayload);
    logWrite(label, errorPayload);

    if (isSdkErrorCode(error, "ENTITY_NOT_IN_CONTEXT")) {
      return "ENTITY_NOT_IN_CONTEXT — the encounter left context before the write completed.";
    } else if (isSdkErrorCode(error, "OPERATION_NOT_CONFIGURED")) {
      return "OPERATION_NOT_CONFIGURED — update isn't configured for this EHR.";
    } else if (isSdkErrorCode(error, "PERMISSION_REQUIRED")) {
      return "PERMISSION_REQUIRED — attempted a disruptive update without permission.";
    } else if (isSdkErrorCode(error, "INVALID_DATA")) {
      return "INVALID_DATA — the update payload was rejected by the EHR.";
    }
    return "Unexpected error — see console/Write Payloads for details.";
  }

  // Task 5: the writeback ceremony for CDS suggestions the provider checked
  // — getCapability -> inspect permissionState -> requestPermission if
  // requestable -> hasPermission gate -> update. "encounter.diagnoses"
  // (diagnosis-gap, lab-driven-suspect, suspect-condition) routes through
  // this context-writeback ceremony, same shape as useProposeUpdate's M3
  // ceremony. "encounter.procedureCodes" (quality-measure) writes through a
  // different mechanism — the Entity API's updateProcedureCodes, which has
  // no capability-check method of its own — so it's a direct call with the
  // same SDKErrorCode error handling, no pre-flight ceremony to run.
  async function writeDiagnoses(sdk: VimSDK, selected: Suggestion[]): Promise<{ success: boolean; message: string }> {
    const allowedFields = CDS_WRITEBACK_FIELD_ALLOWLIST["encounter.diagnoses"];
    if (!allowedFields?.includes("diagnoses")) {
      return { success: false, message: "Writeback target not in the allow-list — refusing to write." };
    }

    const writeback = sdk.ehr.context.encounter;
    const capability = writeback.getCapability("update");
    console.log("[payload] cds encounter.getCapability('update')", capability);
    logWrite("cds encounter.getCapability('update')", capability);

    if (!capability.available) {
      return { success: false, message: capability.reason ?? "Update is not available for this encounter." };
    }
    if (capability.permissionState === "denied") {
      return {
        success: false,
        message: `Permission previously denied this session (disruptive: ${String(capability.disruptive)}).`,
      };
    }

    let permitted = capability.permissionState === "granted";

    if (capability.permissionState === "requestable") {
      let permissionResult: "granted" | "denied";
      try {
        permissionResult = await writeback.requestPermission("update", { fields: allowedFields });
      } catch (error) {
        return { success: false, message: recordCdsWriteError("cds encounter.requestPermission('update') error", error) };
      }
      console.log("[payload] cds encounter.requestPermission('update')", permissionResult);
      logWrite("cds encounter.requestPermission('update')", { result: permissionResult });

      if (permissionResult === "denied") {
        return { success: false, message: "Provider denied the write request — nothing was written." };
      }
      permitted = true;
    }

    // hasPermission() is logged per the ceremony but, as observed during M3
    // testing, can read stale state immediately after requestPermission
    // resolves — trust the fresh result tracked above as an OR-condition.
    const hasPermissionNow = writeback.hasPermission("update");
    console.log("[payload] cds encounter.hasPermission('update')", hasPermissionNow);
    logWrite("cds encounter.hasPermission('update')", { result: hasPermissionNow });

    if (!permitted && !hasPermissionNow) {
      return { success: false, message: "No permission to update — nothing was written." };
    }

    try {
      const proposedFields: Partial<Encounter> = {
        diagnoses: selected.map((s) => ({ code: s.code, description: s.display })),
      };
      const result = await writeback.update(proposedFields, { mode: "append" });
      console.log("[payload] cds encounter.update(...)", result);
      logWrite("cds encounter.update(...)", result);

      return result.success
        ? { success: true, message: `Wrote ${selected.length} diagnosis code(s) successfully.` }
        : { success: false, message: result.error ?? "Update failed." };
    } catch (error) {
      return { success: false, message: recordCdsWriteError("cds encounter.update(...) error", error) };
    }
  }

  async function writeProcedureCodes(
    sdk: VimSDK,
    selected: Suggestion[]
  ): Promise<{ success: boolean; message: string }> {
    const allowedFields = CDS_WRITEBACK_FIELD_ALLOWLIST["encounter.procedureCodes"];
    if (!allowedFields?.includes("billingInformation.procedureCodes")) {
      return { success: false, message: "Writeback target not in the allow-list — refusing to write." };
    }

    try {
      const data: Partial<Encounter> = {
        billingInformation: { procedureCodes: selected.map((s) => ({ code: s.code, description: s.display })) },
      };
      const result = await sdk.ehr.api.encounter.updateProcedureCodes(data);
      console.log("[payload] cds encounter.updateProcedureCodes(...)", result);
      logWrite("cds encounter.updateProcedureCodes(...)", result);

      return result.success
        ? { success: true, message: `Wrote ${selected.length} CPT-II code(s) successfully.` }
        : { success: false, message: "Update failed — no further detail returned by the API." };
    } catch (error) {
      return { success: false, message: recordCdsWriteError("cds encounter.updateProcedureCodes(...) error", error) };
    }
  }

  async function handleConfirmCdsSelections() {
    if (!sdk || !cdsPayload) return;

    const allSuggestions = cdsPayload.groups.flatMap((group) => [
      ...group.suggestions,
      ...(manualSuggestionsByCategory[group.category] ?? []),
    ]);
    const selectedDiagnoses = allSuggestions.filter(
      (s) => selectedSuggestionIds.has(s.id) && s.writeback?.kind === "encounter.diagnoses"
    );
    const selectedProcedureCodes = allSuggestions.filter(
      (s) => selectedSuggestionIds.has(s.id) && s.writeback?.kind === "encounter.procedureCodes"
    );

    if (selectedDiagnoses.length === 0 && selectedProcedureCodes.length === 0) {
      setCdsWriteMessage("Select at least one suggestion to write.");
      return;
    }

    setCdsWriteStatus("updating");
    setCdsWriteMessage(null);

    const results = await Promise.all([
      selectedDiagnoses.length > 0 ? writeDiagnoses(sdk, selectedDiagnoses) : null,
      selectedProcedureCodes.length > 0 ? writeProcedureCodes(sdk, selectedProcedureCodes) : null,
    ]);

    const writtenIds = new Set<string>();
    if (results[0]?.success) selectedDiagnoses.forEach((s) => writtenIds.add(s.id));
    if (results[1]?.success) selectedProcedureCodes.forEach((s) => writtenIds.add(s.id));

    if (writtenIds.size > 0) {
      setWrittenSuggestionIds((prev) => new Set([...prev, ...writtenIds]));
      setSelectedSuggestionIds((prev) => {
        const next = new Set(prev);
        writtenIds.forEach((id) => next.delete(id));
        return next;
      });
    }

    const messages = results.filter((r): r is { success: boolean; message: string } => r !== null).map((r) => r.message);
    const anyFailed = results.some((r) => r && !r.success);
    setCdsWriteStatus(anyFailed ? "error" : "success");
    setCdsWriteMessage(messages.join(" "));
  }

  const cdsWriteInProgress =
    cdsWriteStatus === "checking_capability" ||
    cdsWriteStatus === "requesting_permission" ||
    cdsWriteStatus === "updating";

  return {
    selectedSuggestionIds,
    writtenSuggestionIds,
    cdsWriteInProgress,
    cdsWriteMessage,
    categoryWritability,
    manualSuggestionsByCategory,
    manualLookupOpenCategory,
    manualLookupQuery,
    manualLookupResults,
    manualLookupStatus,
    toggleSuggestionSelection,
    openManualLookup,
    closeManualLookup,
    searchManualLookup,
    addManualSuggestion,
    handleConfirmCdsSelections,
  };
}