"use client";

import { useEffect, useState } from "react";
import type { Diagnosis, Patient, VimSDK } from "@vimconnect/app-sdk";
import { isSdkErrorCode } from "@/lib/vim/sdk-error";

export type EnrichmentStatus = "idle" | "loading" | "loaded" | "unsupported" | "error";

// Entity API enrichment: the pushed context doesn't guarantee full
// demographics/problem data, so pull the patient record explicitly once we
// know who's in view. Not every EHR implements every operation, so
// NOT_IMPLEMENTED is a normal, expected outcome here — not a bug.
export function usePatientEnrichment(
  sdk: VimSDK | null,
  patientId: string | undefined,
  onPayload: (label: string, payload: unknown) => void
) {
  const [enrichedPatient, setEnrichedPatient] = useState<Partial<Patient> | undefined>(undefined);
  const [enrichedProblems, setEnrichedProblems] = useState<Diagnosis[] | undefined>(undefined);
  const [problemsStatus, setProblemsStatus] = useState<EnrichmentStatus>("idle");

  useEffect(() => {
    function resetEnrichedPatient() {
      setEnrichedPatient(undefined);
    }

    if (!sdk || !patientId) {
      resetEnrichedPatient();
      return;
    }

    // Re-bind as consts so their narrowed (non-null) types survive into the
    // nested function below — TS narrowing doesn't cross function boundaries.
    const activeSdk = sdk;
    const activePatientId = patientId;
    let cancelled = false;

    function fetchPatientDetails() {
      activeSdk.ehr.api.patient
        .getPatient({ patientId: activePatientId })
        .then((response) => {
          if (cancelled) return;
          console.log("[payload] patient.getPatient response", response);
          onPayload("patient.getPatient response", response);
          if (response.success) {
            setEnrichedPatient(response.data);
          }
        })
        .catch((error) => {
          if (cancelled) return;

          // Error/SDKError instances don't serialize via JSON.stringify (their
          // message/stack aren't own-enumerable properties), so capture a
          // plain object instead — otherwise the payload dropdown would show
          // an empty "{}" for every failed call.
          const errorPayload = {
            code: (error as { code?: unknown })?.code,
            message: error instanceof Error ? error.message : String(error),
          };
          console.log("[payload] patient.getPatient error", errorPayload);
          onPayload("patient.getPatient error", errorPayload);

          if (isSdkErrorCode(error, "NOT_IMPLEMENTED")) {
            console.warn("CarePilot: patient.getPatient is not implemented for this EHR");
          } else {
            console.error("CarePilot: failed to fetch patient details", error);
          }
        });
    }

    fetchPatientDetails();

    return () => {
      cancelled = true;
    };
  }, [sdk, patientId, onPayload]);

  // Problems are a dedicated Entity API operation — getPatient() does not
  // return them as a side effect (confirmed empirically: a successful
  // getPatient response on one EHR had no `problems` key at all). Independent
  // effect since getPatient/getProblems support can differ per EHR.
  useEffect(() => {
    function resetProblems() {
      setEnrichedProblems(undefined);
      setProblemsStatus("idle");
    }

    if (!sdk || !patientId) {
      resetProblems();
      return;
    }

    const activeSdk = sdk;
    const activePatientId = patientId;
    let cancelled = false;

    function fetchProblems() {
      setProblemsStatus("loading");
      activeSdk.ehr.api.patient
        .getProblems({ patientId: activePatientId })
        .then((response) => {
          if (cancelled) return;
          console.log("[payload] patient.getProblems response", response);
          onPayload("patient.getProblems response", response);
          if (response.success) {
            setEnrichedProblems(response.data);
            setProblemsStatus("loaded");
          } else {
            setProblemsStatus("error");
          }
        })
        .catch((error) => {
          if (cancelled) return;

          const errorPayload = {
            code: (error as { code?: unknown })?.code,
            message: error instanceof Error ? error.message : String(error),
          };
          console.log("[payload] patient.getProblems error", errorPayload);
          onPayload("patient.getProblems error", errorPayload);

          if (isSdkErrorCode(error, "NOT_IMPLEMENTED")) {
            console.warn("CarePilot: patient.getProblems is not implemented for this EHR");
            setProblemsStatus("unsupported");
          } else {
            console.error("CarePilot: failed to fetch problems", error);
            setProblemsStatus("error");
          }
        });
    }

    fetchProblems();

    return () => {
      cancelled = true;
    };
  }, [sdk, patientId, onPayload]);

  return { enrichedPatient, enrichedProblems, problemsStatus };
}