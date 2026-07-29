// The npm package's types describe the full declared Entity API surface,
// but the actual implementation is the CDN-fetched runtime SDK core plus
// whatever this specific EHR/extension build has shipped — which can lag
// behind the types. Confirmed live: handle.api.patient.getLabResults threw
// "is not a function" in the sandbox despite being declared on
// ApiNamespaceMap["patient"] in @vimconnect/app-sdk@0.4.50. Worse, that
// throw happens synchronously while evaluating a Promise.allSettled(...)
// array literal, before allSettled ever gets a chance to catch it — every
// Worker Entity API call goes through this guard instead, so a
// not-yet-implemented method degrades to an explicit unavailable result.
export async function safeApiCall<T>(
  api: unknown,
  method: string,
  label: string
): Promise<T | { success: false }> {
  const target = api as Record<string, unknown>;
  const fn = target[method];
  if (typeof fn !== "function") {
    console.log(`[worker] ${label} not implemented on this EHR/extension build — skipping`);
    return { success: false };
  }
  try {
    return (await fn.call(target)) as T;
  } catch (error) {
    console.log(`[worker] ${label} threw`, error);
    return { success: false };
  }
}
