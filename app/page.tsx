"use client";

import { useCallback, useState } from "react";
import type { Encounter } from "@vimconnect/app-sdk";
import { useVimConnection } from "@/hooks/useVimConnection";
import { usePatientEnrichment } from "@/hooks/usePatientEnrichment";
import { useProposeUpdate } from "@/hooks/useProposeUpdate";
import { PayloadDropdown } from "@/components/PayloadDropdown";
import { CdsSuggestionsPanel } from "@/components/CdsSuggestionsPanel";
import { EncounterPanel } from "@/components/EncounterPanel";
import { appendPayload, type PayloadLogEntry } from "@/lib/payloadLog";

export default function Home() {
  const {
    status,
    sdk,
    encounter,
    patient,
    chartPatient,
    cdsPayload,
    launchContext,
    readPayloads,
    setReadPayloads,
  } = useVimConnection();

  // Raw payload history for the "Write Payloads" dropdown — read-side history
  // lives inside useVimConnection; writes come from two independent
  // ceremonies (M3's demo button and the CDS confirm flow), so it's kept here.
  const [writePayloads, setWritePayloads] = useState<PayloadLogEntry[]>([]);
  const [selectedReadIndex, setSelectedReadIndex] = useState<number | null>(null);
  const [selectedWriteIndex, setSelectedWriteIndex] = useState<number | null>(null);

  const logRead = useCallback(
    (label: string, payload: unknown) => appendPayload(setReadPayloads, label, payload),
    [setReadPayloads]
  );
  const logWrite = useCallback(
    (label: string, payload: unknown) => appendPayload(setWritePayloads, label, payload),
    []
  );

  // identifiers.id is deprecated in favor of identifiers.ehrPatientId, kept
  // here only as a fallback for EHRs that haven't backfilled the new field.
  // chart_open:patient is a fallback source in case encounter_open:patient
  // hasn't fired yet or omits identifiers for some EHR.
  const patientId =
    patient?.identifiers?.ehrPatientId ??
    patient?.identifiers?.id ??
    chartPatient?.identifiers?.ehrPatientId ??
    chartPatient?.identifiers?.id;

  const { enrichedPatient, enrichedProblems, problemsStatus } = usePatientEnrichment(
    sdk,
    patientId,
    logRead
  );

  // Prefer the Entity API's fuller record, then chart_open:patient's richer
  // context projection, then encounter_open:patient's sparse one.
  const demographics =
    enrichedPatient?.demographics ?? chartPatient?.demographics ?? patient?.demographics;
  const patientName = [demographics?.firstName, demographics?.lastName].filter(Boolean).join(" ");
  // getProblems() is the dedicated source; getPatient()/context's embedded
  // `problems` field are kept as low-priority fallbacks in case some other
  // EHR populates them despite what we've observed so far.
  const problems =
    enrichedProblems ?? chartPatient?.problems ?? patient?.problems ?? enrichedPatient?.problems;

  // This sandbox EHR populates the legacy flat fields (cc/diagnoses/isSigned/
  // dateOfService) rather than the newer nested shape the SDK's types mark as
  // current (subjective/assessment/basicInformation) — read both, preferring
  // whichever is actually populated, since other EHRs may use the nested one.
  // `cc` isn't declared on the SDK's Encounter type at all (a live field the
  // type definitions don't account for), so it's read via an explicit extension.
  const encounterWithCc = encounter as (Partial<Encounter> & { cc?: string }) | null;
  const chiefComplaint = encounter?.subjective?.chiefComplaintNotes ?? encounterWithCc?.cc;
  const encounterStatus = String(
    encounter?.basicInformation?.status ?? encounter?.isSigned ?? "status unknown"
  );
  const encounterIsSigned = /sign|lock/i.test(encounterStatus);
  const dateOfService = encounter?.basicInformation?.dateOfService ?? encounter?.dateOfService;
  const diagnoses = encounter?.assessment?.diagnoses?.length
    ? encounter.assessment.diagnoses
    : encounter?.diagnoses;

  const { writeMessage, writeInProgress, handleProposeUpdate } = useProposeUpdate(sdk, logWrite);

  return (
    <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex w-full max-w-md flex-col gap-4 py-16 px-6">
        <div>
          <h1 className="text-xl font-semibold text-black dark:text-zinc-50">CarePilot</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Vim SDK status: {status}</p>
        </div>

        {cdsPayload && cdsPayload.groups.length > 0 && (
          <CdsSuggestionsPanel
            key={cdsPayload.findingId}
            sdk={sdk}
            cdsPayload={cdsPayload}
            launchContext={launchContext}
            logWrite={logWrite}
          />
        )}

        {!encounter && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            No encounter currently in context.
          </p>
        )}

        {encounter && (
          <EncounterPanel
            patientName={patientName}
            dateOfBirth={demographics?.dateOfBirth}
            gender={demographics?.gender}
            encounterStatus={encounterStatus}
            encounterIsSigned={encounterIsSigned}
            dateOfService={dateOfService}
            chiefComplaint={chiefComplaint}
            diagnoses={diagnoses}
            problems={problems}
            problemsStatus={problemsStatus}
            writeInProgress={writeInProgress}
            writeMessage={writeMessage}
            onProposeUpdate={() => {
              void handleProposeUpdate();
            }}
          />
        )}

        <PayloadDropdown
          title="Read Payloads"
          entries={readPayloads}
          selectedIndex={selectedReadIndex}
          onSelect={setSelectedReadIndex}
          emptyMessage="No read payloads captured yet."
        />
        <PayloadDropdown
          title="Write Payloads"
          entries={writePayloads}
          selectedIndex={selectedWriteIndex}
          onSelect={setSelectedWriteIndex}
          emptyMessage="No write/update calls have been made by this app yet."
        />
      </main>
    </div>
  );
}