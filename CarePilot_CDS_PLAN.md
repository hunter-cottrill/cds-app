# PLAN.md — CarePilot Clinical Decision Support Engine

A build plan for a coding agent (Claude Code). Turns CarePilot from a single
ICD-10 suggester into a modular CDS engine on the Vim App SDK. Suggestions are
surfaced identically in the Vim notification and the CarePilot UI, grouped by
category, with clinician-gated writeback.

Diagnosis coding (ICD-10) is the first module, not the whole app. Every module
reuses one safety spine: a controlled vocabulary is the source of codes, the LLM
ranks/selects from a retrieved shortlist (never authors), the provider selects,
and every write passes the Vim permission ceremony.

### Positioning vs. Care Insights (read before building)
This app is meant to be **additive to Care Insights, not a rebuild of it.** Care
Insights surfaces gaps that a connected payer/data source has already computed and
sent (matched server-side, each with a stable Insight/Gap ID) — it fires only when
such a feed exists for the patient. CarePilot instead **derives** opportunities by
reasoning over the raw EHR resources the SDK exposes (encounter narrative, problem/
med/lab/vitals lists). Its distinct value is the whitespace Care Insights cannot
cover: patients or conditions for which no data source sent a gap (uninsured
patients, brand-new problems, findings no plan flagged), and coding/documentation
implied by the *narrative of this specific visit* that a rules-and-feed engine never
receives. Where a payer gap already exists, CarePilot's derived suggestion overlaps
with Care Insights and is redundant; where none exists, it is a genuine safety net.
Build the modules as raw-resource derivation, and label them as complementary, not
as consumers of Care Insights' feed.

**Verified against the published types (`@vimconnect/app-sdk` v0.4.49).** The API
surface below and in `vimconnect-sdk-verified-signatures.md` was extracted from the
package's `dist/index.d.ts`, so the two previously-open questions are now settled by
the types themselves, not assumed: (1) there is **no insights/gaps API** — a
third-party app cannot consume Care Insights' computed gaps, so the payer-gap module
is dropped; (2) encounter diagnosis and CPT-II writeback methods are confirmed, and
there is **no problem-list write** and **no medication write** — so problem-reconcile
can only write as an encounter diagnosis, and Rx stays flag-only. Pin the SDK version
and re-verify against the types on upgrade.

---

## API surface — verified against published types (@vimconnect/app-sdk v0.4.49)

Extracted directly from the package's `dist/index.d.ts` (ground truth, not the
CDN-rendered docs). Full detail in the companion file
`vimconnect-sdk-verified-signatures.md`.

- **Package / types:** `@vimconnect/app-sdk` (ESM-only). Entities `Patient`,
  `Encounter`, `Order`, `Referral`; shared types `Diagnosis`, `Procedure` (the CPT
  type: `{code?, description?}`), `Provider`, `Demographics`, etc. — each with a Zod
  schema (`DiagnosisSchema`, `ProcedureSchema`, …). Validate all EHR data and
  LLM-mapped codes with these. Prefer nested fields (`assessment.diagnoses`,
  `basicInformation.status/dateOfService`) over the deprecated flat aliases.
- **Workflow events:** `sdk.ehr.workflow.on('chart_open'|'encounter_open', cb)`;
  payload carries `event.entities.<entity>` as ID references.
- **Context:** `sdk.ehr.context.onChange('<event>:<entity>', (prev, curr) => …)`.
- **Reads:** `sdk.ehr.api.patient.getPatient()` → `Patient`;
  `sdk.ehr.api.patient.getProblems()` → `Diagnosis[]`.
- **UI writeback ceremony (confirmed):**
  ```
  const cap = sdk.ehr.context.encounter.getCapability('update'); // {available, disruptive, permissionState, updatableFields}
  if (cap.disruptive && cap.permissionState === 'requestable')
    await sdk.ehr.context.encounter.requestPermission('update', { fields });
  if (sdk.ehr.context.encounter.hasPermission('update'))
    await sdk.ehr.context.encounter.update(
      { assessment: { diagnoses: [{ code, description }] } },
      { mode: 'append' }          // mode is 'override' | 'append' ONLY — no 'merge'
    );
  ```
  `update` takes a **nested object**; dot-notation keys throw `INVALID_DATA`. Errors:
  `ENTITY_NOT_IN_CONTEXT`, `OPERATION_NOT_CONFIGURED`, `PERMISSION_REQUIRED`.
- **CPT-II writeback:** `sdk.ehr.api.encounter.updateProcedureCodes(data)` (NOT
  `updateBillingCodes`); field path `billingInformation.procedureCodes: Procedure[]`.
- **Worker `suggestWriteback` (REAL — the original design was correct):** on the
  worker handle when the hook declares it:
  `handle.ehr.context.suggestWriteback({ entity, fields, notification, onGranted(wb),
  onDenied?, onTimeout?, onInvalidated? })`. `onGranted(wb)` receives a pre-authorized
  writer (`wb.ehr.<entity>.update(...)`, `hasPermission` always true inside it). It is
  one-shot, and throws if the UI app is open. `HookDeclaration.operations` is
  `Array<'notify' | 'suggestWriteback'>`. Handle exposes `isValid()` / `onInvalidated`.
- **Two hard NOs confirmed by the types (not just assumed):**
  1. **No insights/gaps API** — nothing to consume Care Insights' computed gaps. The
     `payer-gap` module is NOT buildable on this SDK; drop it.
  2. **No problem-list write method** — only `getProblems()` (read). `problem-reconcile`
     can surface a finding but cannot write to the problem list; its only write route
     is adding the code as an **encounter diagnosis** instead. Adjust that module
     accordingly (see §4).
  (Also: no medication/prescription writeback exists — Rx stays flag-only.)

---

## 0. Read first — hard constraints (do not violate)

Non-negotiable. Each is an acceptance gate.

1. **The LLM selects; it never authors and never writes.** For every category, the
   LLM chooses from a shortlist drawn from a controlled vocabulary and may not emit
   any code absent from that shortlist. No code path writes to the chart without
   (a) explicit provider selection and (b) a successful Vim permission grant.
2. **Every writable value originates from a controlled vocabulary — all categories,
   both entry paths.** Diagnoses/problems → ICD-10-CM (HCC-mapped subset for
   suspects); quality → CPT-II / measure value sets; labs → LOINC; meds → RxNorm.
   The LLM path selects from a retrieved shortlist; the manual path is a search over
   the same vocabulary. No free-text code entry anywhere. Any value not resolvable
   to a vocabulary entry is rejected before display and re-checked before write.
3. **Deterministic evidence beats inference.** Where a gap is established by hard
   data — a payer/customer gap feed, an abnormal lab crossing a threshold, a med on
   the list — detection is deterministic and the LLM only maps/explains it. The LLM
   never decides whether a hard-evidence gap exists. Suggestions carry an evidence
   strength (`confirmed-data` vs `inferred`) and inferred ones are labeled as such.
4. **Risk-tiered writeback.** Documentation writes (diagnoses, problems, CPT-II) are
   Tier A: append-only, clinician-gated. Medication/order writes are Tier B and are
   OUT of v1 — Rx is read-and-flag only. Never write a medication or order in v1.
5. **Secrets are server-only.** LLM and embedding keys live behind `/api/*`. Never
   in the client bundle or `NEXT_PUBLIC_*`.
6. **Verify every SDK call against the docs.** Confirm exact method names/signatures
   against https://developer-docs.getvim.ai/docs (Worker Apps, EHR Connectivity,
   Writeback, Context) before use. Docs win over this plan; flag discrepancies.
7. **Writeback is additive.** Use append/merge, never override. Existing chart data
   is preserved for every category.
8. **Respect the Worker handle lifecycle.** ~10s TTL; check validity before use,
   register invalidation, never assume a handle survives an async LLM call.
9. **Degrade gracefully.** LLM/embedding/vocabulary/EHR-capability failures never
   crash or block the visit — the affected category simply produces nothing.

---

## 1. Objective

On encounter open, run a set of insight modules. Each detects a specific care or
documentation gap, retrieves candidate codes from its controlled vocabulary, has
the LLM rank/select and explain, and offers the provider gated writeback to the
correct chart location. The provider sees all suggestions grouped by category in
both the notification and the UI, plus a manual vocabulary lookup per category.

Existing structure (do not rebuild): Worker (`app/worker/page.tsx`,
`initWorkerVimSDK`), UI (`app/page.tsx`, `initVimSDK`), `/api/*` routes incl. OAuth,
Worker→UI messaging via `workerState`.

---

## 2. Architecture

```
encounter_open
      │
[Worker / CDS engine]
      │  read encounter + patient resources (per enabled modules)
      │  run each InsightModule's deterministic trigger
      │  for triggered modules → POST /api/cds/evaluate  (batched)
      │                                   │
      │                          [Backend]
      │                            per module:
      │                              1. RETRIEVE shortlist from module's vocabulary
      │                              2. LLM RANKS/SELECTS from shortlist (or, for
      │                                 deterministic modules, LLM only maps/explains)
      │                              3. ENFORCE vocabulary membership; dedupe
      │                            → Suggestion[] grouped by category
      │◄──────────  SuggestionSet (all vocabulary-sourced)  ──────┘
      │
      ├── push Vim notification (summary + top items; deep-link payload)
      └── workerState.write('carePilotCds', payload)  ──┐
                                                        │
[UI]  workerState.on('carePilotCds') ◄──────────────────┘
      consumeLaunchContext() on notification open
      render suggestions grouped by category; per-category manual lookup
      on confirm → per-suggestion writeback ceremony to its target/field
```

Ownership: the Worker owns detection + orchestration + notification; the Backend
owns vocabulary retrieval + LLM ranking + membership enforcement; the UI owns
selection (suggested or manual) + the writeback ceremony per target. Notification
and UI render from the same payload.

---

## 3. The InsightModule abstraction (core generalization)

Every category is one `InsightModule`. Adding a category = adding a module; nothing
else in the engine changes.

```ts
type InsightCategory =
  | "diagnosis-gap"        // encounter ICD-10 for the current complaint
  | "suspect-condition"    // HCC recapture / risk adjustment
  | "quality-measure"      // HEDIS/STAR gaps + CPT-II documentation
  | "problem-reconcile"    // chronic conditions missing from problem list
  | "lab-driven-suspect"   // abnormal lab/vital with no matching dx
  | "payer-gap"            // gaps from a customer/payer shared request
  | "med-safety";          // Rx interaction/adherence — FLAG ONLY (Tier B)

type WritebackTarget = {
  // Maps to the VERIFIED API (see "API surface" and the signatures companion file):
  //  "encounter.diagnoses"     → sdk.ehr.context.encounter.update({ assessment: { diagnoses } }, { mode })
  //  "encounter.procedureCodes"→ sdk.ehr.api.encounter.updateProcedureCodes(data)  // billingInformation.procedureCodes
  // NOTE: there is NO problem-list write in the SDK. A problem-reconcile finding is
  // written as an encounter diagnosis (kind "encounter.diagnoses"), not to the problem list.
  kind: "encounter.diagnoses" | "encounter.procedureCodes";
  mode: "append"; // update() supports 'override' | 'append' only — always 'append' here
};

type InsightModule = {
  id: InsightCategory;
  enabled: boolean;
  detection: "deterministic" | "llm-inferred";
  requiredReads: string[];        // resources this module needs (drives scope checks)
  vocabulary: string;             // "ICD-10-CM" | "CPT-II" | "LOINC" | "RxNorm" | ...
  trigger(ctx): boolean;          // deterministic gate; runs before any LLM call
  buildQuery(ctx): string;        // text handed to retrieval
  writeback: WritebackTarget | null; // null for flag-only modules (med-safety)
  llmRole: "rank" | "map-explain" | "none";
};
```

The engine iterates enabled modules, runs `trigger`, and only for triggered modules
calls retrieval + LLM. Deterministic modules (`payer-gap`, `lab-driven-suspect`)
set `llmRole: "map-explain"` — the LLM formats/prioritizes but does not decide the
gap exists.

---

## 4. Insight catalog (build these)

### Tier A — documentation writeback (append-only, gated). Build all.

All Tier A modules **derive** their suggestions from raw EHR resources the SDK
exposes — they do not consume any Care-Insights/payer gap feed. Each overlaps with
Care Insights only when a payer already sent the same gap; each is uniquely valuable
when no feed covers the patient or when the signal lives in the encounter narrative.

- **diagnosis-gap** (module 1, already prototyped). Trigger: chief complaint present
  AND assessment empty/thin. Reads: encounter (subjective, assessment), patient
  problems. Vocabulary: ICD-10-CM. LLM: rank. Writeback: `encounter.diagnoses`.
- **suspect-condition** (HCC recapture / risk adjustment). Trigger: a condition is
  evidenced by problem list + meds + labs + prior encounters but not coded this
  encounter/year. Reads: patient problems/meds/labs, `GET_PATIENT_ENCOUNTERS`.
  Vocabulary: ICD-10-CM restricted to the HCC-mapped subset (needs an HCC/RAF
  mapping table). LLM: rank, but MUST cite the evidencing data; evidenceStrength
  reflects how hard the evidence is. Writeback: `encounter.diagnoses`. Label clearly
  as "suspected — confirm."
- **quality-measure** (HEDIS/STAR + CPT-II). Trigger: patient falls in a measure
  denominator (e.g. diabetic from problem list, age/sex rules) with an open measure
  or a just-satisfied one needing documentation. Reads: patient problems/labs/
  demographics, `GET_ENCOUNTER_CPTS`. Vocabulary: CPT-II Category II codes + measure
  value sets. Detection: deterministic denominator; LLM: map-explain (map the action
  to the right CPT-II code, explain). Writeback: `encounter.procedureCodes` (updateProcedureCodes).
- **problem-reconcile**. Trigger: a chronic condition appears in history/meds but is
  absent from the active problem list. Reads: patient problems/meds,
  `GET_PATIENT_ENCOUNTERS`. Vocabulary: ICD-10-CM (SNOMED optional). LLM: rank with
  evidence. Writeback: **`encounter.diagnoses`** — the SDK has no problem-list write,
  so this surfaces the reconciliation finding and, if the provider accepts, records
  the condition as an encounter diagnosis (the closest available action). Frame the UI
  accordingly ("document this condition on today's encounter"), not as editing the
  problem list.
- **lab-driven-suspect**. Trigger: an abnormal lab/vital crosses a defined threshold
  with no corresponding diagnosis (e.g. A1c ≥ 6.5 & no diabetes dx; sustained
  elevated BP & no HTN dx; low eGFR & no CKD dx). Reads: `GET_ENCOUNTER_LAB_RESULTS`,
  `GET_ENCOUNTER_VITALS`, patient problems. Detection: deterministic thresholds
  (keep threshold rules in code/config, not the LLM); LLM: map-explain. Vocabulary:
  ICD-10-CM (+ LOINC to identify the lab). Writeback: `encounter.diagnoses`. These
  are the highest-trust suggestions because the evidence is a concrete value — show
  the value in the rationale.
- **payer-gap** ⚠️ VERIFY FIRST. This module assumes the SDK exposes a
  Care-Insights/payer gap feed to third-party apps (e.g. via a shared-request/gaps
  read API). Per the positioning note, that exposure is UNVERIFIED — confirm against
  developer-docs.getvim.ai before building. Two outcomes:
  - If a gap-read API exists: consume it. Detection is fully deterministic (gaps come
    from the feed, not the LLM); LLM: map-explain (prioritize, phrase, map each gap to
    its actionable code). This is the least LLM-dependent, most authoritative source —
    prefer it. Vocabulary: ICD-10-CM / CPT-II by gap type. Writeback: routed to
    assessment or billing.
  - If no gap-read API exists (likely, if only raw EHR resources are exposed): DROP
    this module. Do not rebuild the payer feed. The derived modules above already
    cover the whitespace where no feed exists, which is the additive value; the feed
    itself is Care Insights' job.

### Tier B — flag only in v1 (no writeback)

- **med-safety** (Rx). Surface drug–drug and drug–allergy interaction flags and
  adherence concerns as informational alerts. Reads: patient medications/allergies.
  Vocabulary: RxNorm (+ an interaction data source). Writeback: null. Do NOT write
  to the medication list or create orders in v1 — this is a read-and-flag insight.
  A future pass may add gated order writeback; explicitly deferred.

Referral/order steerage is out of scope (different product surface).

---

## 5. Vocabulary layer (generalize the dictionary)

One interface, many code systems. Each vocabulary is a controlled "set list" like
the ICD-10 dictionary, and every module names the vocabulary it draws from.

```ts
interface Vocabulary {
  system: string;                          // "ICD-10-CM" | "CPT-II" | "LOINC" | "RxNorm" | ...
  retrieve(text: string, k: number): VocabEntry[]; // shortlist for the LLM
  lookup(code: string): VocabEntry | null;         // membership enforcement
  search(q: string): VocabEntry[];                 // manual typeahead
}
type VocabEntry = { code: string; description: string; system: string; meta?: Record<string, unknown> };
```

- Load each required code system as a bundled dataset or terminology service:
  ICD-10-CM, CPT-II Category II, LOINC, RxNorm, plus an **HCC/RAF mapping** table
  (for suspect-condition) and **quality measure value sets** (for quality-measure).
- `retrieve`/`lookup`/`search` behave exactly like the ICD-10 helpers from the
  original plan, per system. The semantic index (Task 8) upgrades `retrieve` for all
  systems behind the same signature.
- Expose `GET /api/vocab/search?system=&q=` → `{ results: VocabEntry[] }` for the
  UI's per-category manual lookup.

---

## 6. Data contracts (`packages/types`)

```ts
type EvidenceStrength = "confirmed-data" | "inferred";

type Suggestion = {
  id: string;
  category: InsightCategory;
  code: string;                 // verbatim from the vocabulary entry
  system: string;               // vocabulary system
  display: string;              // official vocabulary description (not LLM text)
  rationale: string;            // LLM, display-only
  confidence: "high" | "medium" | "low";
  evidenceStrength: EvidenceStrength;
  supportingEvidence: string[]; // e.g. ["A1c 7.1 (2026-06-02)", "problem: obesity"]
  writeback: WritebackTarget | null; // null = flag-only (med-safety)
  source: "llm" | "manual" | "payer-feed" | "engine";
};

type CategoryGroup = {
  category: InsightCategory;
  title: string;                // human label, e.g. "Diagnosis gaps"
  triggerReason: string;
  suggestions: Suggestion[];    // vocabulary-sourced; may be empty
};

type CdsPayload = {
  findingId: string;
  encounterId: string;
  generatedAt: string;
  groups: CategoryGroup[];      // one per triggered module
  status: "suggested" | "partially-written" | "dismissed";
};

// Backend evaluate endpoint
type EvaluateRequest = {
  encounter: { chiefComplaint: string; subjective?: string; existingDiagnoses: string[];
               existingCpts: string[]; dateOfService: string; isSigned: boolean };
  patient: { age?: number; sex?: string; problems: string[]; medications: string[];
             allergies: string[]; labs: LabValue[]; vitals: VitalValue[] };
  payerGaps?: PayerGap[];       // from GET_GAPS_FROM_SHARED_REQUEST, when present
  enabledCategories: InsightCategory[];
};
type EvaluateResponse = { groups: CategoryGroup[] };
```

---

## 7. Build tasks (in order; each independently testable)

### Task 0 — Vocabulary layer
Load ICD-10-CM first (unblocks module 1), then CPT-II, LOINC, RxNorm, the HCC/RAF
mapping, and quality value sets. Implement `retrieve`/`lookup`/`search` per system
and the `GET /api/vocab/search` endpoint. Acceptance: `lookup` is exact per system;
search returns only entries of the requested system; datasets load without blocking
startup.

### Task 1 — CDS engine + module registry (Worker)
Implement the `InsightModule` registry and the engine loop: read the needed
resources once, run each enabled module's `trigger`, collect triggered modules, and
POST a single batched `EvaluateRequest`. Guard async against handle expiry. Start
with only `diagnosis-gap` enabled. Acceptance: engine calls the backend once per
encounter with only triggered categories; disabled/untriggered modules cause no
backend work.

### Task 2 — Backend evaluate service (`/api/cds/evaluate`) — retrieve, then rank
Per triggered category: retrieve a shortlist from that module's vocabulary; then
either LLM-rank (select from shortlist only) or LLM-map-explain (deterministic
modules); enforce vocabulary membership (reject off-list, dedupe vs existing chart
data); build `Suggestion`s taking `code`/`display` from the vocabulary entry and
`rationale`/`confidence`/`evidence` from the LLM. Constrain LLM output to an enum of
candidate codes where supported. Parse defensively; per-category failures return an
empty group, never a 500. Acceptance: on-list selections pass; an injected off-list
code is rejected; deterministic modules never let the LLM invent a gap; empty
shortlist ⇒ LLM not called for that category.

### Task 3 — UI: grouped suggestions from shared state
`workerState.on('carePilotCds')`; `consumeLaunchContext()` on notification open.
Render suggestions grouped by category with clear headers, per-suggestion code,
display, confidence, evidenceStrength badge (`suspected` vs `confirmed`), rationale,
and evidence. Multi-select within and across groups. Per-category "Add a different
code" opens the manual lookup (Task 6). Handle empty/loading/no-suggestion states.
Acceptance: rendered groups match payload; suspects are visibly labeled; manual
entry point present per category.

### Task 4 — Notification parity + deep-link
Worker pushes a notification summarizing counts by category (e.g. "3 diagnosis, 1
quality suggestion"), with a deep-link launch payload. Verify against the docs what
the notification supports; surface top items inline only if the API allows, else
summary + open-app. Full interaction always available in the UI. Acceptance:
notification tap opens the UI on the same finding; any inline items are a subset of
the UI's list.

### Task 5 — Writeback ceremony per target
On confirm, group selected suggestions by `WritebackTarget.kind` and run the verified
ceremony (see "API surface"): `getCapability('update')` → if `disruptive` &
`permissionState === 'requestable'`, `requestPermission('update', { fields })` (pass
the specific dot-notation field paths you intend to write, so one prompt covers all
selected codes for that entity) → `hasPermission('update')` → write. Route by kind:
`encounter.diagnoses` → `sdk.ehr.context.encounter.update({ assessment: { diagnoses } },
{ mode: 'append' })` (nested object — no dot-notation keys); `encounter.procedureCodes`
→ `sdk.ehr.api.encounter.updateProcedureCodes(data)` writing
`billingInformation.procedureCodes` (`Procedure[]`). There is no problem-list write —
problem-reconcile selections write as `encounter.diagnoses`. Handle
`ENTITY_NOT_IN_CONTEXT` / `OPERATION_NOT_CONFIGURED` / `PERMISSION_REQUIRED` /
`INVALID_DATA` with clear messaging. Flag-only suggestions (med-safety) have no write
action. On success mark written items and set payload status; on denial write nothing.
Acceptance: grant → each selection written via its correct method, existing data
preserved; deny → zero writes; mixed selection across kinds each routes correctly;
a dot-notation update payload is rejected in a test (guards the nested-object rule).

### Task 6 — Manual lookup per category (vocabulary-backed)
A searchable picker per category that queries `GET /api/vocab/search?system=&q=` and
lists entries of that category's vocabulary. Selection joins the same set as
`source: "manual"` and flows through Task 5. No free-text codes; backend re-checks
`lookup` on write. Acceptance: search returns only that system's entries; a manual
pick writes via the ceremony; no path admits a non-vocabulary value.

### Task 7 — Enable the remaining modules
Turn on suspect-condition, quality-measure, problem-reconcile, lab-driven-suspect,
and med-safety (flag-only) one at a time, each with its trigger, reads, vocabulary,
and writeback wired per §4. Use threshold rules (in config) for lab-driven-suspect.
Handle payer-gap conditionally: first verify against developer-docs.getvim.ai
whether the SDK exposes a gap-read API; build the module only if it does, otherwise
drop it (see §4). Acceptance per module: fires only on its trigger; suggestions are
vocabulary-sourced; deterministic modules don't rely on the LLM to detect the gap;
med-safety surfaces flags and offers no write; payer-gap is either feed-backed or
absent — never a re-derivation of the feed.

### Task 8 — Semantic retrieval index (upgrade `retrieve` for all vocabularies)
Build once keyword retrieval passes. Embed each vocabulary's descriptions into a
persisted, versioned similarity index; embed the query with the same model; return
top-N entries (verbatim vocabulary rows). Hybrid-union with keyword hits, dedupe,
cap at k. Server-side keys; fall back to keyword retrieval if unavailable. Same
signature, so no downstream change. Acceptance: lay-phrasing fixtures per system
(e.g. "can't catch my breath" → R06.0) surface the expected code where keyword
missed; disabling the index falls back without error. Keep fixtures as a retrieval
regression suite.

### Task 9 — Capability awareness + degradation
Drive behavior off `getManifest()`/`getCapability()`. Confirm required scopes/actions
per enabled module (encounter read, patient read, CPTs, lab/vitals reads, gaps
action, and assessment/billing/problem-list writes). If a write target isn't
configured on the current EHR, show that category's suggestions read-only with a
reason. Acceptance: on an EHR missing a given write capability, that category renders
read-only while others still write.

---

## 8. Test matrix (must all pass)

- Each module fires only on its own trigger; untriggered modules do no backend work.
- Every displayed/writable value across all categories exists in its vocabulary. Two
  injections are rejected: an off-list LLM code, and a manual value not in the
  vocabulary — neither reaches selection or chart.
- Deterministic modules: with the LLM mocked to hallucinate a gap, no gap is created
  for payer-gap or lab-driven-suspect (detection is code, not model).
- Evidence: suspect-condition and lab-driven suggestions carry the evidencing data in
  `supportingEvidence` and are labeled by `evidenceStrength`.
- Writeback routing: a mixed selection (a diagnosis + a CPT-II + a problem) writes
  each to assessment / billing / problem list respectively; existing data preserved.
- Deny permission on any target → nothing written for that target.
- med-safety produces flags and exposes no write action anywhere.
- Retrieval recall (Task 8): lay-phrasing fixtures surface expected codes; index
  disabled falls back to keyword.
- Any LLM/embedding/vocabulary/EHR-capability failure degrades that category to empty
  or read-only; the app never crashes or blocks the visit.
- Worker handle expiry mid-evaluate is handled; no exception.

---

## 9. Guardrails for the agent

- Confirm all SDK names/signatures against the live docs before use; names here are
  indicative.
- LLM/embedding keys server-side only.
- No write without explicit provider selection AND Vim permission grant.
- Every code (any category, LLM or manual) must resolve to its vocabulary; LLM ranks
  a shortlist, never emits off-list; re-check membership on write.
- Deterministic evidence detection stays in code; the LLM never decides a hard gap
  exists.
- v1 is Tier A documentation writeback only. No medication or order writes. Rx is
  flag-only.
- Append/merge only, never override.
- Gate every module behind its deterministic trigger; batch the backend call;
  respect handle TTL; fail safe per category.

## 10. Out of scope (v1)
- Medication/order writeback (Tier B — flag only for now).
- Referral/order steerage (separate product surface).
- Persisting suggestions/analytics beyond in-session state.
- Model fine-tuning; use hosted models via the backend.
