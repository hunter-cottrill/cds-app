import type { Diagnosis } from "@vimconnect/app-sdk";
import type { EnrichmentStatus } from "@/hooks/usePatientEnrichment";

export function EncounterPanel({
  patientName,
  dateOfBirth,
  gender,
  encounterStatus,
  encounterIsSigned,
  dateOfService,
  chiefComplaint,
  diagnoses,
  problems,
  problemsStatus,
  writeInProgress,
  writeMessage,
  onProposeUpdate,
}: {
  patientName: string;
  dateOfBirth?: string;
  gender?: string;
  encounterStatus: string;
  encounterIsSigned: boolean;
  dateOfService?: string;
  chiefComplaint?: string;
  diagnoses?: Diagnosis[];
  problems?: Diagnosis[];
  problemsStatus: EnrichmentStatus;
  writeInProgress: boolean;
  writeMessage: string | null;
  onProposeUpdate: () => void;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 shadow-md dark:border-zinc-800 dark:bg-zinc-950">
      <div className="card card-neutral">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          Patient
        </h2>
        <p className="mt-1 text-base text-black dark:text-zinc-50">
          {patientName || "Unknown"}
          {dateOfBirth && ` · DOB ${dateOfBirth}`}
          {gender && ` · ${gender}`}
        </p>
      </div>

      <div className="card card-neutral">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Encounter
          </h2>
          <span className={`badge ${encounterIsSigned ? "badge-status-closed" : "badge-status-open"}`}>
            {encounterStatus}
          </span>
        </div>
        <p className="mt-1 text-base text-black dark:text-zinc-50">{dateOfService && dateOfService}</p>
        {chiefComplaint && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">CC: {chiefComplaint}</p>
        )}
      </div>

      <div className={`card ${diagnoses?.length ? "card-positive" : "card-warning"}`}>
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          Assessment
        </h2>
        {diagnoses?.length ? (
          <ul className="mt-1 list-disc pl-4 text-sm text-black dark:text-zinc-50">
            {diagnoses.map((dx, i) => (
              <li key={dx.code ?? i}>{dx.description ?? dx.code ?? "Unlabeled diagnosis"}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">No diagnoses documented yet.</p>
        )}
      </div>

      <div className={`card ${problems?.length ? "card-positive" : "card-neutral"}`}>
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          Problem list
        </h2>
        {problems?.length ? (
          <ul className="mt-1 list-disc pl-4 text-sm text-black dark:text-zinc-50">
            {problems.map((dx, i) => (
              <li key={dx.code ?? i}>{dx.description ?? dx.code ?? "Unlabeled problem"}</li>
            ))}
          </ul>
        ) : problemsStatus === "loading" ? (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Loading…</p>
        ) : problemsStatus === "unsupported" ? (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Not supported via Entity API on this EHR.
          </p>
        ) : problemsStatus === "error" ? (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Failed to load.</p>
        ) : (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No active problems on file.</p>
        )}
      </div>

      <div className="card card-neutral">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          Propose encounter update
        </h2>
        <button
          type="button"
          onClick={onProposeUpdate}
          disabled={writeInProgress}
          className="btn btn-secondary mt-2"
        >
          {writeInProgress ? "Working…" : "Propose assessment note"}
        </button>
        {writeMessage && <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{writeMessage}</p>}
      </div>
    </section>
  );
}