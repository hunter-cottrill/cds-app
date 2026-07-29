"use client";

import { useEffect, useRef, useState } from "react";
import { initVimSDK, type Encounter, type Patient, type VimSDK } from "@vimconnect/app-sdk";
import type { CdsPayload } from "@/lib/cds/types";
import { appendPayload, type PayloadLogEntry } from "@/lib/payloadLog";

export type ConnectionStatus = "connecting" | "connected" | "error";

export interface LaunchContext {
  source: "worker-notification";
  launchPayload: Record<string, unknown>;
}

// Owns the UI app's connection to the Vim SDK: initVimSDK(), activation,
// launch-context consumption, and every context/workflow/workerState
// subscription. Everything downstream (enrichment, writeback ceremonies,
// rendering) reads off the state this hook returns.
export function useVimConnection() {
  const initialized = useRef(false);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [sdk, setSdk] = useState<VimSDK | null>(null);
  const [encounter, setEncounter] = useState<Partial<Encounter> | null>(null);
  const [patient, setPatient] = useState<Partial<Patient> | null>(null);
  const [chartPatient, setChartPatient] = useState<Partial<Patient> | null>(null);
  const [cdsPayload, setCdsPayload] = useState<CdsPayload | null>(null);
  const [launchContext, setLaunchContext] = useState<LaunchContext | null>(null);

  // Raw payload history for the "Read Payloads" dropdown.
  const [readPayloads, setReadPayloads] = useState<PayloadLogEntry[]>([]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    let unsubscribeChartOpen: (() => void) | undefined;
    let unsubscribeEncounter: (() => void) | undefined;
    let unsubscribePatient: (() => void) | undefined;
    let unsubscribeChartPatient: (() => void) | undefined;
    let unsubscribeCds: (() => void) | undefined;

    // Populated by /launch after a successful OAuth code exchange. If absent,
    // initVimSDK() falls back to its own token_endpoint-query-param resolution.
    const accessToken = sessionStorage.getItem("vim_access_token") ?? undefined;
    const idToken = sessionStorage.getItem("vim_id_token") ?? undefined;

    initVimSDK({ debug: true, accessToken, idToken })
      .then((sdkInstance) => {
        sdkInstance.hub.setActivationStatus("ENABLED");

        // M6: consume-once. Must be read exactly once per app open, right
        // when the SDK connects, rather than deferred into a lazy useState
        // initializer — here the SDK instance itself is only available
        // after this async connect resolves, not synchronously at mount.
        const consumedLaunchContext = sdkInstance.consumeLaunchContext();
        if (consumedLaunchContext) {
          console.log("[payload] consumeLaunchContext", consumedLaunchContext);
          setLaunchContext(consumedLaunchContext);
        }

        unsubscribeCds = sdkInstance.workerState.on<CdsPayload>(
          "carePilotCds",
          (_prev, next) => {
            console.log("[payload] carePilotCds (from Worker)", next);
            setCdsPayload(next);
          }
        );

        unsubscribeChartOpen = sdkInstance.ehr.workflow.on("chart_open", (event) => {
          console.log("[payload] chart_open event", event);
          appendPayload(setReadPayloads, "chart_open event", event);

          // EventEntityMap types entities.patient as a full `Patient`, but the
          // real chart_open payload is a bare entity reference
          // ({ entityType, id, type }), not a resolved Patient record.
          const patient = event.entities.patient as unknown as {
            entityType: string;
            id: string;
            type: "existing" | "new";
          };
          console.log("chart_open: patient", patient.id);
        });

        // Vim SDK context payloads wrap entity data under `.fields` (alongside
        // `id`/`type`/`identifier` metadata) — `curr` itself is `undefined`,
        // not an empty object, when the encounter/patient leaves context.
        unsubscribeEncounter = sdkInstance.ehr.context.onChange(
          "encounter_open:encounter",
          (_prev, curr) => {
            console.log("[payload] encounter_open:encounter", curr);
            appendPayload(setReadPayloads, "encounter_open:encounter", curr);

            if (curr) {
              // `cc` isn't declared on the SDK's Encounter type, but is the
              // field this EHR (and the SDK's own docs example) populates.
              const fieldsWithCc = curr.fields as Partial<Encounter> & { cc?: string };
              console.log("Active encounter:", fieldsWithCc.cc);
            }
            setEncounter(curr?.fields ?? null);
          }
        );
        unsubscribePatient = sdkInstance.ehr.context.onChange(
          "encounter_open:patient",
          (_prev, curr) => {
            console.log("[payload] encounter_open:patient", curr);
            appendPayload(setReadPayloads, "encounter_open:patient", curr);
            setPatient(curr?.fields ?? null);
          }
        );
        // encounter_open:patient only carries identifiers in this EHR;
        // chart_open:patient carries the fuller demographics projection (but
        // no problem list — confirmed absent from every source we checked),
        // so subscribe to it too as an enrichment fallback.
        unsubscribeChartPatient = sdkInstance.ehr.context.onChange(
          "chart_open:patient",
          (_prev, curr) => {
            console.log("[payload] chart_open:patient", curr);
            appendPayload(setReadPayloads, "chart_open:patient", curr);
            setChartPatient(curr?.fields ?? null);
          }
        );

        setSdk(sdkInstance);
        setStatus("connected");
      })
      .catch((error) => {
        console.error("CarePilot: failed to initialize Vim SDK", error);
        setStatus("error");
      });

    return () => {
      unsubscribeChartOpen?.();
      unsubscribeEncounter?.();
      unsubscribePatient?.();
      unsubscribeChartPatient?.();
      unsubscribeCds?.();
    };
  }, []);

  return {
    status,
    sdk,
    encounter,
    patient,
    chartPatient,
    cdsPayload,
    launchContext,
    readPayloads,
    setReadPayloads,
  };
}