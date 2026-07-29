"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  initWorkerVimSDK,
  type Allergy,
  type ApiNamespaceMap,
  type ApiResponse,
  type Diagnosis,
  type Encounter,
  type LabResult,
  type Order,
  type PaginatedResponse,
  type WorkerContextHandle,
  type WorkerWorkflowHandle,
  type WorkflowEvent,
} from "@vimconnect/app-sdk";
import { evaluateCds } from "@/lib/cds/engine";
import type { ModuleContext } from "@/lib/cds/modules/types";
import type { LabResultInput } from "@/lib/cds/types";
import {
  buildCdsNotificationText,
  pickTopSuggestion,
  removeSuggestionFromPayload,
} from "@/lib/cds/notification";
import { CDS_WRITEBACK_FIELD_ALLOWLIST } from "@/lib/cds/writebackAllowlist";
import { detectDrugAllergyConflicts } from "@/lib/cds/medSafety/detectConflicts";
import { safeApiCall } from "@/lib/vim/safeApiCall";
import { runOAuthLaunchFlow } from "@/lib/vim/oauth";

type ConnectionStatus = "connecting" | "connected" | "error";

// The shape actually delivered to WorkerContextCallback — confirmed
// empirically to be wrapped the same way as the UI's context.onChange
// payload ({ id, type, identifier, fields }), contradicting the SDK's own
// doc comment claiming T is "the projected entity data shape" directly.
// `cc` isn't declared on Encounter at all; it's this EHR's real live field.
type EncounterContextFields = Partial<Encounter> & { cc?: string };

// Builds the CDS engine's ModuleContext from context fields plus live Entity
// API reads — patient problems/labs, encounter CPTs — needed by
// quality-measure/lab-driven-suspect/suspect-condition. handle.api is only
// loosely typed (ApiNamespace, an index signature of `unknown`), unlike the
// UI SDK's sdk.ehr.api (typed as ApiNamespaceMap & Record<string, any>) —
// cast through the SDK's own published ApiNamespaceMap, not `any`. Each read
// is independent via Promise.allSettled: a NOT_IMPLEMENTED or failure on one
// doesn't block the others (degrade gracefully).
async function buildModuleContext(
  fields: EncounterContextFields,
  handle: WorkerContextHandle
): Promise<ModuleContext> {
  const chiefComplaint = fields.subjective?.chiefComplaintNotes ?? fields.cc;
  const diagnoses: Diagnosis[] | undefined = fields.assessment?.diagnoses?.length
    ? fields.assessment.diagnoses
    : fields.diagnoses;
  // basicInformation.status is declared as "LOCKED" | "UNLOCKED", and the
  // deprecated flat isSigned is declared boolean — but this EHR's real wire
  // value for isSigned has been observed as a string like "signed"/"open"
  // (see app/page.tsx). String()-coerce both before comparing so neither
  // declared type blocks reading whatever's actually on the wire.
  const statusValue = String(fields.basicInformation?.status ?? fields.isSigned ?? "").toLowerCase();
  const isSigned = statusValue === "locked" || statusValue === "signed" || statusValue === "true";

  const patientApi = handle.api.patient as ApiNamespaceMap["patient"];
  const encounterApi = handle.api.encounter as ApiNamespaceMap["encounter"];

  const [problemsResult, labsResult, cptsResult] = await Promise.allSettled([
    safeApiCall<ApiResponse<Diagnosis[]>>(patientApi, "getProblems", "patient.getProblems"),
    safeApiCall<PaginatedResponse<LabResult>>(patientApi, "getLabResults", "patient.getLabResults"),
    safeApiCall<ApiResponse<Encounter>>(encounterApi, "getProcedureCodes", "encounter.getProcedureCodes"),
  ]);

  const problems =
    problemsResult.status === "fulfilled" && problemsResult.value.success
      ? problemsResult.value.data.map((dx) => dx.code).filter((code): code is string => Boolean(code))
      : [];

  const labs: LabResultInput[] =
    labsResult.status === "fulfilled" && labsResult.value.success
      ? labsResult.value.data.flatMap((panel) =>
          (panel.results ?? []).map((result) => ({
            loinc: result.loinc,
            name: result.name,
            value: result.value,
            unit: result.unit,
            date: result.date,
          }))
        )
      : [];

  // Prefer the live encounter CPT read over the context-embedded field —
  // fall back to context if the live read failed or came back empty.
  const liveCpts =
    cptsResult.status === "fulfilled" && cptsResult.value.success
      ? (cptsResult.value.data.billingInformation?.procedureCodes ?? [])
          .map((cpt) => cpt.code)
          .filter((code): code is string => Boolean(code))
      : [];
  const contextCpts = (fields.billingInformation?.procedureCodes ?? [])
    .map((cpt) => cpt.code)
    .filter((code): code is string => Boolean(code));

  return {
    chiefComplaint,
    existingDiagnoses: (diagnoses ?? []).map((dx) => dx.code).filter((code): code is string => Boolean(code)),
    existingCpts: liveCpts.length > 0 ? liveCpts : contextCpts,
    dateOfService: fields.basicInformation?.dateOfService ?? fields.dateOfService,
    isSigned,
    problems,
    labs,
  };
}

// Module 8 — med-safety: event-triggered, not context-triggered, so it
// lives outside the InsightModule/evaluateCds engine entirely (see
// lib/cds/medSafety/detectConflicts.ts). order_select/order_sign are
// one-shot workflow events — WorkerWorkflowCallback's `event.entities.order`
// is only an identifier (confirmed against the real WorkflowEvent type,
// which is the generic schema, not the order-specific one used by the UI
// SDK's typed `ehr.workflow.on`), so the full order — with medications —
// has to be fetched via handle.api.order.getOrderById(), which resolves
// from the current (order) context scope while this handle is still valid.
async function handleOrderWorkflowEvent(event: WorkflowEvent, handle: WorkerWorkflowHandle) {
  console.log(`[worker] ${event.type}`);

  const orderApi = handle.api.order as ApiNamespaceMap["order"];
  const patientApi = handle.api.patient as ApiNamespaceMap["patient"];

  const [orderResult, allergiesResult] = await Promise.allSettled([
    safeApiCall<ApiResponse<Order>>(orderApi, "getOrderById", "order.getOrderById"),
    safeApiCall<PaginatedResponse<Allergy>>(patientApi, "getAllergies", "patient.getAllergies"),
  ]);

  // Re-check validity after the async reads — the handle's 10s TTL may have
  // lapsed, or a newer event may have superseded it, while those were in flight.
  if (!handle.api.isValid()) {
    handle.close();
    return;
  }

  const medications =
    orderResult.status === "fulfilled" && orderResult.value.success
      ? orderResult.value.data.medications ?? []
      : [];
  const allergies =
    allergiesResult.status === "fulfilled" && allergiesResult.value.success ? allergiesResult.value.data : [];

  const conflicts = detectDrugAllergyConflicts(medications, allergies);
  if (conflicts.length === 0) {
    handle.close();
    return;
  }

  const text = conflicts
    .map((c) => `<b>${c.allergyName}</b> allergy vs. ordered <b>${c.medicationName}</b>`)
    .join("\n");

  // 'critical' disables auto-dismiss and requires explicit acknowledgment —
  // the right primitive for a safety flag, as opposed to the 'info'
  // notifications elsewhere in this file. No suggestWriteback here: a
  // drug-allergy conflict is a flag for the clinician to reconcile, not a
  // code CarePilot can propose writing on its own.
  handle.hub?.pushNotification.show({
    title: "CarePilot — possible drug-allergy conflict",
    text,
    notificationId: `carepilot-med-safety-${event.type}-${Date.now()}`,
    type: "critical",
  });
}

function WorkerFlow() {
  const searchParams = useSearchParams();
  const initialized = useRef(false);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    let unsubscribeEncounter: (() => void) | undefined;
    let unsubscribeOrderSelect: (() => void) | undefined;
    let unsubscribeOrderSign: (() => void) | undefined;

    async function connectWorker(accessToken?: string, idToken?: string) {
      try {
        const worker = await initWorkerVimSDK({ debug: true, accessToken, idToken });
        setStatus("connected");

        // Med-safety: fields is a no-op on workflow.register (workflow
        // events carry entity references only, per the SDK's own
        // HookDeclaration doc comment) — just "notify" to populate handle.hub.
        unsubscribeOrderSelect = worker.ehr.workflow.register(
          "order_select",
          { operations: ["notify"] },
          handleOrderWorkflowEvent
        );
        unsubscribeOrderSign = worker.ehr.workflow.register(
          "order_sign",
          { operations: ["notify"] },
          handleOrderWorkflowEvent
        );

        // M4: the observe step moves into the Worker.
        //
        // The SDK's own `fields`/`debounceMs` HookDeclaration options proved
        // unreliable here: a registration using fields:['fields.cc'] +
        // debounceMs:800 never fired on the actual encounter-open event
        // (confirmed via a parallel ungated registration that DID fire
        // immediately with fields.cc populated), and instead fired later —
        // on leaving the encounter — carrying stale internal state. Worth
        // noting the SDK's own doc comment on debounceMs: "Phase 1 —
        // implemented last (Step 10)", consistent with this being a rougher
        // corner of the API. Reimplementing the same intent (only act once
        // meaningful data is present; don't fire on every intermediate
        // tick) directly in the handler instead, since a gate-free
        // registration is what actually delivers fresh data reliably.
        let debounceTimer: ReturnType<typeof setTimeout> | undefined;
        let pendingHandle: { close(): void } | undefined;

        unsubscribeEncounter = worker.ehr.context.register<{
          id?: string;
          fields?: EncounterContextFields;
        }>(
          "encounter_open:encounter",
          // "notify" for the plain/summary notifications; "suggestWriteback"
          // for the top-suggestion Agree/Disagree fast path — populates
          // handle.ehr.context.
          { operations: ["notify", "suggestWriteback"] },
          (prev, curr, handle) => {
            console.log("[worker] encounter_open:encounter", prev, curr);

            if (debounceTimer) clearTimeout(debounceTimer);
            pendingHandle?.close();
            pendingHandle = undefined;

            const fields = curr?.fields;
            if (!fields?.cc) {
              // Not meaningful yet, or the encounter left context — nothing
              // to reason about.
              handle.close();
              return;
            }

            pendingHandle = handle;
            const encounterId = curr?.id ?? "unknown";
            debounceTimer = setTimeout(() => {
              void runCdsEngine(fields, encounterId, handle);
              pendingHandle = undefined;
            }, 800);
          }
        );

        // Task 1: assemble the module context, run the CDS engine (gate on
        // each enabled module's trigger, then one batched backend call for
        // whichever fired), and publish the result to workerState. Falls
        // back to the plain M4 "encounter opened" notification when nothing
        // triggers, matching the old evaluateEncounter()'s null-proposal case.
        async function runCdsEngine(
          fields: EncounterContextFields,
          encounterId: string,
          handle: WorkerContextHandle
        ) {
          const ctx = await buildModuleContext(fields, handle);
          const payload = await evaluateCds(encounterId, ctx);

          // Re-check validity AFTER the async engine call — if a newer
          // context change superseded this handle while the backend call was
          // in flight, this result is stale and shouldn't be published over
          // whatever the newer invocation is already producing.
          if (!handle.hub?.isValid()) {
            handle.close();
            return;
          }

          if (!payload) {
            // notificationId includes a per-fire timestamp so Vim's Hub
            // never dedupes it — a deliberate testing convenience for a
            // sandbox with a limited pool of encounters to reopen. The
            // "right" production ID is stable per encounter, confirmed via
            // result.status === "deduped"; revert once there's enough
            // sandbox variety to test without it.
            handle.hub.pushNotification.show({
              title: "CarePilot",
              text: `Encounter opened — CC: ${fields.cc ?? "n/a"}`,
              notificationId: `carepilot-encounter-${encounterId}-${Date.now()}`,
              type: "info",
            });
            return;
          }

          worker.workerState.write("carePilotCds", payload);

          const topSuggestion = pickTopSuggestion(payload);
          const allowedFields = topSuggestion?.writeback
            ? CDS_WRITEBACK_FIELD_ALLOWLIST[topSuggestion.writeback.kind]
            : undefined;

          // Full interaction (every suggestion, manual lookup, confirm) only
          // ever lives in the UI, which the launchPayload below deep-links
          // into on tap. Without a top pick whose target we know how to
          // write, fall back to the plain Task 4 informational notification.
          if (!topSuggestion || !allowedFields) {
            if (handle.hub?.isValid()) {
              handle.hub.pushNotification.show({
                title: "CarePilot suggestions",
                text: buildCdsNotificationText(payload),
                notificationId: `carepilot-cds-${encounterId}-${Date.now()}`,
                type: "info",
                launchPayload: { encounterId, findingId: payload.findingId },
              });
            }
            return;
          }

          // Re-check EHR-context validity specifically before touching
          // handle.ehr — the async engine call above is exactly the gap
          // where a newer context change or TTL expiry could invalidate it.
          if (!handle.ehr?.context.isValid()) {
            return;
          }

          handle.ehr.context.onInvalidated((reason) => {
            console.log(`[worker] cds suggestWriteback handle invalidated: ${reason} — no write`);
          });

          try {
            // Agree/Disagree fast path for the single top-ranked suggestion —
            // Vim's Hub renders the approve/deny controls natively. Only
            // this one suggestion is offered here; the full ranked list,
            // manual lookup, and multi-select confirm stay UI-only (Task 3/5/6).
            handle.ehr.context.suggestWriteback({
              entity: "encounter",
              fields: allowedFields,
              notification: {
                title: "CarePilot suggestion",
                text: buildCdsNotificationText(payload),
                // notificationId includes a per-fire timestamp so Vim's Hub
                // never dedupes it — a deliberate testing convenience for a
                // sandbox with a limited pool of encounters to reopen. The
                // "right" production ID is stable per encounter; revert once
                // there's enough sandbox variety to test without it.
                notificationId: `carepilot-cds-suggest-${encounterId}-${Date.now()}`,
                type: "info",
                launchPayload: { encounterId, findingId: payload.findingId },
              },
              onGranted: async (wb) => {
                const result = await wb.ehr.encounter.update(
                  { diagnoses: [{ code: topSuggestion.code, description: topSuggestion.display }] },
                  { mode: "append" }
                );
                console.log("[worker] cds suggestWriteback granted, update result:", result);
                if (result.success) {
                  // Keep the UI panel's list consistent with what's now on
                  // the chart — same findingId, so the panel re-renders
                  // in place rather than remounting/resetting selection.
                  worker.workerState.write(
                    "carePilotCds",
                    removeSuggestionFromPayload(payload, topSuggestion.id)
                  );
                }
              },
              onDenied: () => {
                // Clean no-op on the chart — the suggestion remains fully
                // selectable in the UI panel if the provider reconsiders.
                console.log("[worker] cds suggestWriteback denied — no write");
              },
              onTimeout: () => {
                console.log("[worker] cds suggestWriteback timed out — no write");
              },
              onInvalidated: () => {
                console.log("[worker] cds suggestWriteback invalidated before response — no write");
              },
            });
          } catch (error) {
            const errorName = error instanceof Error ? error.name : typeof error;
            const errorMessage = error instanceof Error ? error.message : String(error);
            const isSidepanelOpen =
              errorName === "SidepanelOpenError" || /sidepanel/i.test(errorMessage);

            if (isSidepanelOpen) {
              // Expected, not an error: the UI panel is open, so the pull
              // channel (workerState, already published above) is how the
              // provider sees the full list — no push notification needed.
              console.log(
                "[worker] cds suggestWriteback skipped — UI panel is open, using pull channel"
              );
              return;
            }

            console.error("[worker] cds suggestWriteback threw synchronously", error);
            if (handle.hub?.isValid()) {
              handle.hub.pushNotification.show({
                title: "CarePilot — suggestion error",
                text: `${errorName}: ${errorMessage}`,
                notificationId: `carepilot-cds-suggest-fallback-${encounterId}-${Date.now()}`,
                type: "warning",
              });
            }
          }
        }
      } catch (error) {
        console.error("CarePilot Worker: failed to initialize Vim Worker SDK", error);
        setStatus("error");
      }
    }

    void runOAuthLaunchFlow({
      searchParams,
      csrfKeyPrefix: "vim_worker_csrf",
      redirectPath: "/worker",
      onExchanged: ({ accessToken, idToken }) => connectWorker(accessToken, idToken),
      onError: (message) => {
        console.error(`CarePilot Worker: ${message}`);
        setStatus("error");
      },
      // No launch context on the URL — fall back to the SDK's own
      // token_endpoint auto-fetch, in case this document is reloaded
      // outside of a fresh Worker launch.
      onNoLaunchContext: () => {
        void connectWorker();
      },
    });

    return () => {
      unsubscribeEncounter?.();
      unsubscribeOrderSelect?.();
      unsubscribeOrderSign?.();
    };
  }, [searchParams]);

  return <p style={{ padding: 24 }}>CarePilot Worker status: {status}</p>;
}

export default function WorkerPage() {
  return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading…</p>}>
      <WorkerFlow />
    </Suspense>
  );
}