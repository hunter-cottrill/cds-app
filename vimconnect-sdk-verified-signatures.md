# @vimconnect/app-sdk — verified signatures (from published types)

Extracted directly from `@vimconnect/app-sdk` **v0.4.49** `dist/index.d.ts` on npm
(the ground-truth type surface, not the CDN-rendered docs pages). Use these to
finalize the CDS plan.

## Insights / gaps API — DOES NOT EXIST
No `insight`, `gap`, `sharedRequest`, or `careInsight` symbol anywhere in the types.
A third-party SDK app CANNOT read Care-Insights-computed gaps. → payer-gap module is
not buildable; drop it.

## Encounter writeback (diagnoses)
`update` lives on the context entity namespace. Nested object; dot-notation keys throw.
```ts
await sdk.ehr.context.encounter.update(
  { assessment: { diagnoses: [{ code: 'I10', description: '...' }] } },
  { mode: 'append' }            // mode: 'override' | 'append'  (NO 'merge' on update)
);
// flat top-level also accepted: update({ diagnoses: [...], billingInformation: { procedureCodes: [...] } })
```
Throws SDKError: `ENTITY_NOT_IN_CONTEXT` | `OPERATION_NOT_CONFIGURED` |
`PERMISSION_REQUIRED` | `INVALID_DATA` (dot-notation key).

## CPT-II writeback — method is updateProcedureCodes (NOT updateBillingCodes)
```ts
await sdk.ehr.api.encounter.updateProcedureCodes(data /* Partial<Encounter> */);
// field path: billingInformation.procedureCodes : Procedure[]
```
`Procedure` (a.k.a. the CPT type) = `{ code?: string; description?: string }`.

## Diagnosis type
`Diagnosis = { code?; status?; system?; onSetDate?; description? }` (all optional).

## Writeback ceremony (UI app) — confirmed
```ts
const cap = sdk.ehr.context.encounter.getCapability('update'); // { available, disruptive, permissionState, updatableFields }
if (cap.disruptive && cap.permissionState === 'requestable')
  await sdk.ehr.context.encounter.requestPermission('update', { fields?: string[] });
if (sdk.ehr.context.encounter.hasPermission('update'))
  await sdk.ehr.context.encounter.update(data, { mode });
```
`ContextWritebackOperation = { available: boolean; disruptive: boolean; updatableFields: string[] }`.
Permission states: `granted | requestable | denied`.

## Worker suggestWriteback — REAL (the original CarePilot design was correct)
Present on the worker handle only when the hook declares it.
```ts
worker.ehr.context.register(key, { operations: ['notify','suggestWriteback'], fields, ... }, (data, handle) => {
  handle.ehr.context.suggestWriteback({
    entity: 'encounter',
    fields: string[],                     // dot-notation paths to be written
    notification: NotificationDetails,    // (autoCloseOnAppOpen implicitly false)
    onGranted: async (wb) => { await wb.ehr.encounter.update({ ... }); }, // pre-authorized, hasPermission always true here
    onDenied?, onTimeout?, onInvalidated?, onAppStatusChange?,
  });
});
```
Handle: `isValid()`, `onInvalidated(cb)`. `HookDeclaration.operations?: Array<'notify'|'suggestWriteback'>`.
Note: `suggestWriteback` throws if the UI app is currently open; it's one-shot (auto-closes the handle).

## Reads (Entity API)
```ts
sdk.ehr.api.patient.getPatient()  -> ApiResponse<Patient>
sdk.ehr.api.patient.getProblems() -> ApiResponse<Diagnosis[]>
// also centralized: sdk.ehr.api.getPatient(id, fields?)
```

## Problem-list WRITE — DOES NOT EXIST
Only `getProblems()` (read). No problem-list update method in the types. →
problem-reconcile can SUGGEST but cannot write to the problem list; its only
writeback route is adding the code as an encounter diagnosis instead.

## Package facts
- name `@vimconnect/app-sdk`, ESM-only (`dist/index.mjs`), types `dist/index.d.ts`
- Zod schemas exported for every entity/shared type (PatientSchema, EncounterSchema,
  DiagnosisSchema, ProcedureSchema, ProviderSchema, DemographicsSchema, …)
- Encounter has deprecated flat aliases (`diagnoses`, `isSigned`, `dateOfService`,
  `type`, `id`); prefer `assessment.diagnoses`, `basicInformation.status/dateOfService/type`,
  `identifiers.ehrEncounterId`.
