"use client";

import { useState } from "react";
import type { Encounter, VimSDK } from "@vimconnect/app-sdk";
import { isSdkErrorCode } from "@/lib/vim/sdk-error";
import type { WriteStatus } from "@/lib/vim/writeback";

// M3: the permission-gated writeback ceremony, run by hand (no agent/
// suggestWriteback involved) — getCapability -> inspect disruptive/
// permissionState -> requestPermission if requestable -> hasPermission
// gate -> update. Every step's result is logged to the Write Payloads
// dropdown so the whole ceremony is inspectable, not just its outcome.
export function useProposeUpdate(
  sdk: VimSDK | null,
  logWrite: (label: string, payload: unknown) => void
) {
  const [writeStatus, setWriteStatus] = useState<WriteStatus>("idle");
  const [writeMessage, setWriteMessage] = useState<string | null>(null);

  async function handleProposeUpdate() {
    if (!sdk) return;

    const writeback = sdk.ehr.context.encounter;
    // requestPermission('update') on this EHR rejected `assessment` with
    // INVALID_FIELDS, naming the actual configured allowlist: "Valid leaf
    // fields: [diagnoses, billingInformation.procedureCodes]" — writeback
    // permission is scoped per-field by EHR configuration, not just
    // available/unavailable at the operation level. `diagnoses` is used here
    // since it's both valid and the closest fit to "assessment field."
    const proposedFields: Partial<Encounter> = {
      diagnoses: [
        {
          code: "Z00.00",
          description: "CarePilot demo diagnosis — permission-gated update test",
        },
      ],
    };

    function recordWriteError(label: string, error: unknown) {
      // Error/SDKError instances don't serialize via JSON.stringify, so
      // capture a plain object instead (same reasoning as the read-side
      // error logging elsewhere).
      const errorPayload = {
        code: (error as { code?: unknown })?.code,
        message: error instanceof Error ? error.message : String(error),
      };
      console.log(`[payload] ${label}`, errorPayload);
      logWrite(label, errorPayload);
      setWriteStatus("error");

      if (isSdkErrorCode(error, "ENTITY_NOT_IN_CONTEXT")) {
        setWriteMessage("ENTITY_NOT_IN_CONTEXT — the encounter left context before the write completed.");
      } else if (isSdkErrorCode(error, "OPERATION_NOT_CONFIGURED")) {
        setWriteMessage("OPERATION_NOT_CONFIGURED — update isn't configured for this EHR.");
      } else if (isSdkErrorCode(error, "PERMISSION_REQUIRED")) {
        setWriteMessage("PERMISSION_REQUIRED — attempted a disruptive update without permission.");
      } else {
        setWriteMessage("Unexpected error — see console/Write Payloads for details.");
      }
    }

    // 1. getCapability('update')
    setWriteStatus("checking_capability");
    setWriteMessage(null);
    const capability = writeback.getCapability("update");
    console.log("[payload] encounter.getCapability('update')", capability);
    logWrite("encounter.getCapability('update')", capability);

    if (!capability.available) {
      setWriteStatus("not_available");
      setWriteMessage(capability.reason ?? "Update is not available for this encounter.");
      return;
    }

    // 2. Inspect disruptive / permissionState before deciding what to do next.
    if (capability.permissionState === "denied") {
      setWriteStatus("denied");
      setWriteMessage(
        `Permission previously denied this session (disruptive: ${String(capability.disruptive)}).`
      );
      return;
    }

    // Tracks whether we already have a fresh, authoritative "granted" answer
    // from this very ceremony — either capability said so up front, or
    // requestPermission just confirmed it a moment ago.
    let permitted = capability.permissionState === "granted";

    // 3/4. requestPermission('update') if requestable
    if (capability.permissionState === "requestable") {
      setWriteStatus("requesting_permission");
      let permissionResult: "granted" | "denied";
      try {
        permissionResult = await writeback.requestPermission("update", {
          fields: Object.keys(proposedFields),
        });
      } catch (error) {
        recordWriteError("encounter.requestPermission('update') error", error);
        return;
      }
      console.log("[payload] encounter.requestPermission('update')", permissionResult);
      logWrite("encounter.requestPermission('update')", { result: permissionResult });

      if (permissionResult === "denied") {
        setWriteStatus("denied");
        setWriteMessage("Provider denied the write request — nothing was written.");
        return;
      }
      permitted = true;
    }

    // 5. hasPermission('update') — called and logged per the ceremony, but
    // not trusted to override a grant we just confirmed directly above: it
    // can read stale state immediately after requestPermission resolves
    // (confirmed empirically — requestPermission returned "granted" while
    // hasPermission() in the same tick still reported false).
    const hasPermissionNow = writeback.hasPermission("update");
    console.log("[payload] encounter.hasPermission('update')", hasPermissionNow);
    logWrite("encounter.hasPermission('update')", { result: hasPermissionNow });

    if (!permitted && !hasPermissionNow) {
      setWriteStatus("denied");
      setWriteMessage("No permission to update — nothing was written.");
      return;
    }

    // 6. update(...)
    setWriteStatus("updating");
    try {
      // 'append' adds to the existing diagnoses array rather than replacing
      // it wholesale, unlike 'override'/'merge'.
      const result = await writeback.update(proposedFields, { mode: "append" });
      console.log("[payload] encounter.update(...)", result);
      logWrite("encounter.update(...)", result);

      if (result.success) {
        setWriteStatus("success");
        setWriteMessage("Update written successfully.");
      } else {
        setWriteStatus("error");
        setWriteMessage(result.error ?? "Update failed.");
      }
    } catch (error) {
      recordWriteError("encounter.update(...) error", error);
    }
  }

  const writeInProgress =
    writeStatus === "checking_capability" ||
    writeStatus === "requesting_permission" ||
    writeStatus === "updating";

  return { writeMessage, writeInProgress, handleProposeUpdate };
}