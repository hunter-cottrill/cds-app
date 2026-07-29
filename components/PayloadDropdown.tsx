import type { PayloadLogEntry } from "@/lib/payloadLog";

export function PayloadDropdown({
  title,
  entries,
  selectedIndex,
  onSelect,
  emptyMessage,
}: {
  title: string;
  entries: PayloadLogEntry[];
  selectedIndex: number | null;
  onSelect: (index: number) => void;
  emptyMessage: string;
}) {
  const effectiveIndex = selectedIndex ?? entries.length - 1;
  const selected = entries[effectiveIndex];

  return (
    <details className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <summary className="cursor-pointer text-sm font-medium text-zinc-500 dark:text-zinc-400">
        {title} ({entries.length})
      </summary>
      {entries.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{emptyMessage}</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          <select
            className="rounded border border-zinc-300 bg-white p-1 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            value={effectiveIndex}
            onChange={(event) => onSelect(Number(event.target.value))}
          >
            {entries.map((entry, i) => (
              <option key={i} value={i}>
                {entry.label} — {new Date(entry.timestamp).toLocaleTimeString()}
              </option>
            ))}
          </select>
          <pre className="max-h-64 overflow-auto rounded bg-zinc-100 p-2 text-xs text-black dark:bg-zinc-900 dark:text-zinc-50">
            {JSON.stringify(selected?.payload, null, 2)}
          </pre>
        </div>
      )}
    </details>
  );
}