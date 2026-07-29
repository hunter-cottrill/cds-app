import type { CdsPayload, Suggestion } from "./types";

// The single suggestion offered through the notification's fast-path
// Agree/Disagree (suggestWriteback) — the first suggestion of the first
// non-empty group. With only diagnosis-gap enabled there's exactly one
// group, so this is just its top-ranked code; the rule generalizes once
// more categories are enabled without needing to change.
export function pickTopSuggestion(payload: CdsPayload): Suggestion | null {
  for (const group of payload.groups) {
    if (group.suggestions.length > 0) return group.suggestions[0];
  }
  return null;
}

// Task 4: notification summary text for a CDS payload — counts by category,
// plus the single top suggestion as a subset preview. Full interaction
// (every suggestion, manual lookup, confirm) is only ever in the UI; the
// notification's job is just enough to earn a tap or a quick agree/disagree.
export function buildCdsNotificationText(payload: CdsPayload): string {
  const nonEmptyGroups = payload.groups.filter((group) => group.suggestions.length > 0);
  const summary = nonEmptyGroups
    .map((group) => `${group.suggestions.length} ${group.title}`)
    .join(", ");

  const topSuggestion = pickTopSuggestion(payload);
  if (!topSuggestion) return summary;

  return `${summary}\n<b>${topSuggestion.code}</b> — ${topSuggestion.display}`;
}

// Removes a suggestion — e.g. one just written via the notification's
// Agree/Disagree fast path — from its group, so the UI panel (which
// republishes from this same payload via workerState) no longer offers a
// code that's already on the chart.
export function removeSuggestionFromPayload(payload: CdsPayload, suggestionId: string): CdsPayload {
  return {
    ...payload,
    status: "partially-written",
    groups: payload.groups.map((group) => ({
      ...group,
      suggestions: group.suggestions.filter((suggestion) => suggestion.id !== suggestionId),
    })),
  };
}
