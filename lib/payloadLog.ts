import type { Dispatch, SetStateAction } from "react";

export interface PayloadLogEntry {
  label: string;
  timestamp: number;
  payload: unknown;
}

export const MAX_LOGGED_PAYLOADS = 20;

export function appendPayload(
  setEntries: Dispatch<SetStateAction<PayloadLogEntry[]>>,
  label: string,
  payload: unknown
) {
  setEntries((prev) => [
    ...prev.slice(-(MAX_LOGGED_PAYLOADS - 1)),
    { label, timestamp: Date.now(), payload },
  ]);
}