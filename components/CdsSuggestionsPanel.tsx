import type { VimSDK } from "@vimconnect/app-sdk";
import type { CdsPayload } from "@/lib/cds/types";
import type { LaunchContext } from "@/hooks/useVimConnection";
import { useCdsWriteback } from "@/hooks/useCdsWriteback";

// Rendered with `key={cdsPayload.findingId}` by the parent — remounting on a
// new payload resets all of useCdsWriteback's selection/manual-lookup state
// for free, so this component doesn't need its own reset effect.
export function CdsSuggestionsPanel({
  sdk,
  cdsPayload,
  launchContext,
  logWrite,
}: {
  sdk: VimSDK | null;
  cdsPayload: CdsPayload;
  launchContext: LaunchContext | null;
  logWrite: (label: string, payload: unknown) => void;
}) {
  const {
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
  } = useCdsWriteback(sdk, cdsPayload, logWrite);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-blue-300 bg-blue-50 p-4 shadow-md dark:border-blue-800 dark:bg-blue-950">
      {launchContext && (
        <p className="text-xs font-medium text-blue-700 dark:text-blue-300">
          Opened from a CarePilot notification
        </p>
      )}
      <h2 className="text-sm font-semibold text-blue-800 dark:text-blue-200">CDS suggestions</h2>

      {cdsPayload.groups.map((group) => {
        const manualSuggestions = manualSuggestionsByCategory[group.category] ?? [];
        const allGroupSuggestions = [...group.suggestions, ...manualSuggestions];
        const writability = categoryWritability[group.category];
        const writable = writability?.available ?? true;

        return (
          <div key={group.category} className="flex flex-col gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="text-sm font-semibold text-black dark:text-zinc-50">{group.title}</h3>
                {!writable && <span className="badge badge-warning">read-only</span>}
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">{group.triggerReason}</p>
              {!writable && writability?.reason && (
                <p className="text-xs text-amber-700 dark:text-amber-400">{writability.reason}</p>
              )}
            </div>

            {allGroupSuggestions.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No auto-suggestions for this category.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {allGroupSuggestions.map((suggestion) => {
                  const written = writtenSuggestionIds.has(suggestion.id);
                  return (
                    <li
                      key={suggestion.id}
                      className={`card confidence-${suggestion.confidence} flex flex-col gap-1.5`}
                    >
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={selectedSuggestionIds.has(suggestion.id)}
                          disabled={written || !writable}
                          onChange={() => toggleSuggestionSelection(suggestion.id)}
                        />
                        <span className="flex flex-1 flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-black dark:text-zinc-50">
                              {suggestion.code} — {suggestion.display}
                            </span>
                            {written && <span className="badge badge-info">written</span>}
                            {suggestion.source === "manual" && (
                              <span className="badge badge-neutral">manual</span>
                            )}
                          </span>
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className={`badge badge-confidence-${suggestion.confidence}`}>
                              {suggestion.confidence} confidence
                            </span>
                            <span className="badge badge-neutral">
                              {suggestion.evidenceStrength === "confirmed-data"
                                ? "confirmed"
                                : "suspected"}
                            </span>
                          </span>
                          <span className="text-xs text-zinc-700 dark:text-zinc-300">
                            {suggestion.rationale}
                          </span>
                          {suggestion.supportingEvidence.length > 0 && (
                            <span className="text-xs italic text-zinc-500 dark:text-zinc-500">
                              {suggestion.supportingEvidence.join(" · ")}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}

            {writable &&
              (manualLookupOpenCategory === group.category ? (
                <div className="card card-neutral flex flex-col gap-2 border-blue-200 dark:border-blue-900 dark:bg-zinc-950">
                  <input
                    type="text"
                    autoFocus
                    placeholder="Search ICD-10-CM…"
                    value={manualLookupQuery}
                    onChange={(e) => {
                      void searchManualLookup(group.category, e.target.value);
                    }}
                    className="rounded-md border border-zinc-300 bg-white p-1.5 text-sm shadow-sm outline-none transition-colors focus:border-blue-400 dark:border-zinc-700 dark:bg-zinc-900"
                  />
                  {manualLookupStatus === "loading" && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Searching…</p>
                  )}
                  {manualLookupStatus === "error" && (
                    <p className="text-xs text-red-600 dark:text-red-400">Search failed.</p>
                  )}
                  {manualLookupResults.length > 0 && (
                    <ul className="flex max-h-40 flex-col gap-1 overflow-auto">
                      {manualLookupResults.map((entry) => (
                        <li key={entry.code}>
                          <button
                            type="button"
                            onClick={() => addManualSuggestion(group.category, entry)}
                            className="w-full rounded-md px-2 py-1 text-left text-xs text-black transition-colors hover:bg-blue-100 active:bg-blue-200 dark:text-zinc-50 dark:hover:bg-blue-900 dark:active:bg-blue-800"
                          >
                            {entry.code} — {entry.description}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" onClick={closeManualLookup} className="btn-ghost self-start">
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openManualLookup(group.category)}
                  className="btn-outline-blue self-start"
                >
                  + Add a different code
                </button>
              ))}
          </div>
        );
      })}

      <div>
        <button
          type="button"
          onClick={() => {
            void handleConfirmCdsSelections();
          }}
          disabled={cdsWriteInProgress || selectedSuggestionIds.size === 0}
          className="btn btn-primary"
        >
          {cdsWriteInProgress ? "Working…" : `Confirm selected (${selectedSuggestionIds.size})`}
        </button>
        {cdsWriteMessage && (
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{cdsWriteMessage}</p>
        )}
      </div>
    </section>
  );
}