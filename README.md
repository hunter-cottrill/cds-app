# CDS App

A clinical decision support (CDS) assistant built on the **Vim App SDK** (`@vimconnect/app-sdk`) — a Next.js app that runs inside an EHR via the Vim Connect browser extension, watches an encounter as it's documented, and surfaces coding/documentation gaps with a permission-gated way to act on them.

> This started as a course project (see [`Vim_SDK_Project_CarePilot.md`](Vim_SDK_Project_CarePilot.md), which still refers to it by its original course-assigned name). The repo was renamed to avoid confusion with an unrelated, existing healthcare software company of that name — some internal identifiers still carry the old name.

## How it fits into an EHR

Vim Connect is a browser extension that injects a sidebar ("Vim Hub") into web-based EHRs. This app loads as two separate surfaces inside that hub, talking to the extension over `@vimconnect/app-sdk`:

- **UI app** (`app/page.tsx`, `app/launch/page.tsx`) — the visible sidebar panel. Subscribes to encounter/patient context, renders suggestions, and hosts the manual code-lookup + confirm-and-write flow.
- **Worker app** (`app/worker/page.tsx`) — a headless, hidden document. Does the actual observing and reasoning: registers for context changes and workflow events, runs the CDS engine, and pushes notifications or writeback suggestions independent of whether the UI panel is even open.

Because the extension normalizes each EHR (athena, eCW, Elation, etc.) into one common event/entity model, none of this code is EHR-specific.

## What it does

The Worker evaluates a small set of independent **CDS modules** against whatever's currently on the encounter and the patient's chart. Each module either fires or doesn't; whichever fire get batched into one call to Claude and published back to the UI.

| Module | Trigger | What it suggests | How the code is picked |
|---|---|---|---|
| **diagnosis-gap** | Chief complaint present, no diagnosis yet | An ICD-10-CM code matching the chief complaint | LLM selects from a shortlist retrieved by keyword — never invents a code |
| **quality-measure** | Patient falls in a quality-measure denominator (e.g. diabetic with no A1c documentation this encounter) | A CPT-II Category II code | Selected deterministically by rule; LLM only writes the rationale |
| **lab-driven-suspect** | A lab result crosses a defined threshold with no corresponding diagnosis on file | An ICD-10-CM code | Deterministic threshold rule; LLM only writes the rationale |
| **suspect-condition** | A risk-adjustment-relevant (HCC) condition is on the problem list but not coded this encounter | The same ICD-10-CM code, recaptured | Deterministic problem-list filter; LLM only writes the rationale |
| **med-safety** | An order is placed/signed for a medication that conflicts with a documented allergy | A `critical`, must-acknowledge notification (no code — this one's a flag, not a suggestion) | Fully deterministic drug/allergen cross-check, no LLM involved |

Every suggestion carries a confidence level and a plain-language rationale grounded only in the evidence that triggered it. Nothing is ever written to the chart without an explicit clinician grant — see **Writeback** below.

## Data it reads

- **Encounter context** (pushed continuously while the encounter is open): chief complaint, existing diagnoses, signed/locked status, date of service, documented CPT codes.
- **Patient problem list** — via the Entity API, on-demand.
- **Lab results** — via the Entity API, on-demand.
- **Order medications and patient allergies** — read only when an `order_select`/`order_sign` workflow event fires (med-safety), scoped to that order.

Not every EHR/extension build implements every one of these reads yet — the Worker calls each through a small guard (`lib/vim/safeApiCall.ts`) that checks the method actually exists before calling it, so a not-yet-implemented read degrades to "no data" instead of crashing the whole CDS run.

## Writeback

Every write passes through the SDK's real permission ceremony — `getCapability` → `requestPermission` if requestable → `update` only once granted — never a shortcut. Two write targets are supported:

- `encounter.diagnoses` — diagnosis-gap, lab-driven-suspect, suspect-condition
- `encounter.procedureCodes` — quality-measure

The Worker also offers a push-notification fast path for the single top-ranked suggestion (`suggestWriteback`, with native Agree/Disagree buttons in the Hub); the full ranked list, manual code lookup, and multi-select confirm live in the UI panel.

## Getting started

```bash
npm install
```

Create `.env.local` with:

```bash
NEXT_PUBLIC_CLIENT_ID=      # Vim app client ID
CLIENT_SECRET=              # Vim app client secret — server-only, never exposed to the client
NEXT_PUBLIC_ENV=staging     # or "production"
ANTHROPIC_API_KEY=          # read implicitly by @anthropic-ai/sdk
```

Then run the dev server:

```bash
npm run dev
```

This app has **two entry points that must both be registered** with Vim (developer portal / your Vim rep) — the UI app's launch URL and, separately, the Worker's entry URL at `/worker`. If suggestions or notifications never appear, that registration is the first thing to check.

## Project layout

```
app/
  page.tsx           UI app — renders suggestions, encounter/patient panels
  launch/page.tsx    UI app OAuth launch handler
  worker/page.tsx    Worker app — context/workflow registration, CDS engine, notifications
  api/               Server routes: token exchange, CDS evaluation (Claude), vocab search
lib/cds/
  modules/           One file per CDS module (trigger + candidate detection)
  vocab/             Curated ICD-10-CM / CPT-II code subsets
  medSafety/         Drug-allergy conflict detection (event-triggered, separate from the module engine)
  engine.ts          Runs enabled modules, assembles the batched evaluate request
hooks/               UI-side SDK connection, patient enrichment, writeback ceremonies
components/          UI panels
```

## Learn more

- [Next.js Documentation](https://nextjs.org/docs)
- [Vim App SDK docs](https://developer-docs.getvim.ai/docs/)
