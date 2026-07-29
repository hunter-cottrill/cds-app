# IGNORE THIS PLAN. IT IS AN OUTDATED PLAN THAT IS NO LONGER IN USE.

# Project 1 — *CarePilot*: An Agentic Point-of-Care Assistant on the Vim SDK

**Course:** Applied Healthcare Platform Engineering for Solution Engineers
**Format:** Guided build project · individual · ~1 working week
**Toolchain:** Claude Code + `@vimconnect/app-sdk` (TypeScript/React/Next.js)
**Prerequisite reading:** Vim App SDK docs — *Getting Started*, *EHR Connectivity*, *Worker Apps*, *Writeback*

---

## Preface for the student

You have spent two weeks learning *what* Vim sells. This project is about *why the product is shaped the way it is* — and the fastest way to internalize that is to build a small version of it yourself. Care Insights, at its core, is a program that (a) notices when a provider opens a patient, (b) reasons over that patient's data, and (c) proposes a discrete, writeback-ready action inside the EHR without derailing the visit. Every commercial conversation you will ever have — RAF accuracy, gap closure, "does this disrupt my providers?", "how does the data get back into my chart?" — is a conversation about those three steps.

We will build those three steps. The vehicle is a deliberately small agent named **CarePilot**. It is not a product; it is a *teaching instrument* engineered to force you through every layer of the SDK that matters in a real deal. When you finish, you should be able to sit across from a prospect's CTO, open your laptop, and prototype their use case live. That is the actual job.

A note on intellectual honesty, which matters more in healthcare software than almost anywhere: an agent that writes to a medical record is a consequential object. A large part of this project is not "make the AI clever" but "make the AI's cleverness *safe, gated, and refusable by the clinician*." Hold that tension the whole way through. It is the difference between a demo that closes and a demo that scares.

---

## 1. Learning objectives

By the end of the project you will be able to:

1. **Explain the Vim Connect execution model** — the Chrome extension, the injected Vim Hub sidebar, the CDN-loaded core SDK, and the MessageChannel bridge — and draw it on a whiteboard from memory.
2. **Distinguish the two SDK entry points** and justify when each is correct: the UI app (`initVimSDK`, event-subscription model) versus the headless **Worker app** (`initWorkerVimSDK`, register-handler model).
3. **Wire the four EHR-connectivity primitives** — Workflow Events, Context, Entity API, and Writeback — and articulate the semantic difference between a one-shot *event* and a continuously-updating *context*.
4. **Implement the permission-aware writeback flow** (capability → permission → update) and defend why disruptive writes must be clinician-gated.
5. **Compose an agent** that reasons over encounter context and produces a *suggested* writeback, using the Worker `suggestWriteback` handshake with its `onGranted` / `onDenied` / `onTimeout` branches.
6. **Reason about the Worker handle lifecycle** (the 10-second TTL, invalidation reasons) and write code that is correct under expiry.
7. **Map SDK capabilities onto Vim's commercial products** so you can translate any prospect's stated need into a concrete SDK design in real time.
8. **Drive Claude Code as an engineering collaborator** — decomposing a spec, generating typed SDK scaffolding, and iterating against the docs rather than against your assumptions.

---

## 2. Background: the platform model you are building against

Read this section as theory before you touch code. It is examinable in the sense that the design decisions below will not make sense without it.

Vim Connect is a Chrome extension that injects an application hub — the **Vim Hub** — into web-based EHR systems. The extension detects EHR context (which patient, which encounter), extracts data from the page, and renders a sidebar into which *your application loads as an iframe*. Your app talks to the extension through `@vimconnect/app-sdk` over a MessageChannel. The core SDK is fetched at runtime from a CDN and is deliberately **not** bundled into your app, so every app on the network shares one communication layer and your bundle stays small.

This architecture is the technical expression of the commercial "moat" you studied in onboarding — **consistency across every EHR**. The extension normalizes eleven-plus EHRs into one event-and-entity model, so the app you write once runs everywhere. When a prospect asks "do you support athena *and* eClinicalWorks?", the honest and powerful answer is "you write to our model, not to theirs" — and this project makes that answer real in your hands.

Two application shapes exist:

- **UI apps** initialize with `initVimSDK()` and run visibly in the sidebar. They *subscribe* to events (`sdk.ehr.workflow.on(...)`, `sdk.ehr.context.onChange(...)`).
- **Worker apps** initialize with `initWorkerVimSDK()` and run headlessly in a hidden offscreen document — no UI. They *register* handlers (`worker.ehr.context.register(...)`) that receive a short-lived, scoped `handle` for each context change. Workers are the correct home for background analysis, proactive notifications, data sync, and — critically for us — **AI assistants that process encounter context and suggest documentation.**

CarePilot is deliberately a **Worker-first agent with a thin UI companion**, because that is exactly the architecture of an in-workflow clinical assistant and exactly the architecture the docs nominate for AI. You will feel *why* the Worker exists rather than being told.

---

## 3. The system to build

### 3.1 One-sentence specification

> When a provider opens an encounter, CarePilot's background agent reads the encounter and patient context, reasons about a single high-value documentation or care-gap opportunity, and offers the provider a one-tap, permission-gated writeback into the EHR — surfacing its reasoning in a sidebar panel the provider can open but never *must*.

### 3.2 Why this scope, and not more

This is a Care-Insights-shaped problem reduced to its irreducible teaching core. We are not building gap-detection rules engines, risk models, or a Zus data pipeline. We are building the *loop*: observe → reason → propose → let the human decide. Adding more features would add lines of code without adding understanding. Resist scope creep; the grading rewards depth on the loop, not breadth of features.

### 3.3 Architecture

```
Encounter opened in EHR (browser tab)
│
├── Vim Connect Extension  ── detects context, extracts fields, injects Hub
│
├── CarePilot Worker  (initWorkerVimSDK — headless)
│     • registers on 'encounter_open:encounter'
│         with { operations: ['notify','suggestWriteback'],
│                 fields: [...gating fields...], debounceMs: ... }
│     • on fire: read context (+ Entity API if needed)
│     • call the reasoning layer (the "agent")  ──►  external LLM / rules
│     • push a notification  ── and ── suggestWriteback(...)
│           onGranted → wb.ehr.encounter.update({ assessment: ... })
│           onDenied  → record decline, surface nothing
│           onTimeout → clean up, no write
│     • worker.workerState.write('carePilotFinding', {...})   ──┐
│                                                                │
└── CarePilot UI App  (initVimSDK — sidebar panel)              │
      • sdk.workerState.on('carePilotFinding', ...)  ◄──────────┘
      • renders the agent's reasoning + evidence
      • consumeLaunchContext() when opened from the notification
```

Note the two channels of provider interaction, both of which mirror real Care Insights UX: a **push notification** (proactive, ignorable) and a **sidebar panel** (pull, on-demand). The Worker never writes silently; it *suggests*, and the clinician grants.

### 3.4 The "agent" component

The agent is the reasoning layer invoked inside the Worker handler. For this project it must:

- Accept a structured snapshot of encounter + patient context.
- Produce a **typed proposal** — a small object of the form `{ finding, rationale, evidence[], proposedWriteback: { entity, fields } }`.
- Be **deterministic in its interface** even if stochastic in its internals: whatever you put behind it (an LLM call, a rules table, or a hybrid), the Worker must receive the same typed proposal shape.

You may implement the agent's brain with an LLM (via your own backend endpoint — never embed a secret client-side; see §5) or, if you prefer to isolate the SDK learning from model plumbing, with a transparent rules function. **Both are acceptable for grading**, because the pedagogical point is the *contract between agent and EHR*, not the sophistication of the inference. A student who ships a clean rules-based agent with a flawless permission handshake scores higher than one who ships a clever LLM with an unsafe write.

> **Design constraint (non-negotiable).** The agent proposes; the clinician disposes. There is no code path in which CarePilot writes to the record without passing through `suggestWriteback` and an explicit `onGranted`. This is both a technical requirement and a rehearsal of the single most important sentence you will say in a clinical-software sales call.

---

## 4. Milestones

Each milestone is a checkpoint with a demonstrable artifact. Do them in order; each depends on the last.

**M0 — Environment & mental model (½ day).** -Complete-
Install Node 18+, the SDK (`npm install @vimconnect/app-sdk zod`), and the Vim Connect Chrome extension; obtain a developer account, a registered app (OAuth client ID/secret), and access to a supported EHR (or the staging environment) from your Vim representative. Deliverable: a whiteboard photo (or ASCII sketch) of the execution model from §2, reproduced *without looking*. If you cannot draw it, you are not ready to build it.

**M1 — First contact (½ day).** -Complete-
Scaffold the Next.js project structure and stand up a minimal UI app that calls `initVimSDK()`, sets `sdk.hub.setActivationStatus('ENABLED')`, and logs `chart_open` events. Deliverable: a screenshot of a real `chart_open` event payload in your console. You have now proven the pipe works end-to-end.

**M2 — Reading the patient (1 day).** -Complete-
Extend the UI app to subscribe to `encounter_open:encounter` context changes and, when an encounter is present, enrich it with one `sdk.ehr.api.*` Entity API call (e.g. pull the problem list or demographics). Deliverable: a sidebar panel that displays a live, typed summary of the current encounter. Write a paragraph in your project log distinguishing *why* you used context for one field and the Entity API for another.

**M3 — The permission-gated write (1 day).** -Complete-
Before any agent, master the writeback flow by hand. Implement a button that proposes a trivial encounter update (e.g. a chief-complaint or assessment field) and walks the full ceremony: `getCapability('update')` → inspect `disruptive` / `permissionState` → `requestPermission('update')` if `requestable` → `update(...)` only if `hasPermission('update')`. Handle all three error codes (`ENTITY_NOT_IN_CONTEXT`, `OPERATION_NOT_CONFIGURED`, `PERMISSION_REQUIRED`). Deliverable: a screen recording of the permission prompt appearing, being *denied*, and your app correctly writing nothing.

**M4 — Going headless (1 day).**
Introduce the Worker app (`initWorkerVimSDK`). Move the observe step into `worker.ehr.context.register('encounter_open:encounter', { operations: ['notify'], fields: [...], debounceMs: ... }, handler)`. Use the `fields` gate so the handler fires only once meaningful data is present, and `debounceMs` to avoid thrashing. Push a notification from the handle. Deliverable: a notification that appears proactively on encounter open, *with no sidebar interaction*, plus a written explanation of your `fields`/`debounceMs` choices and what problem each solves.

**M5 — The agent and the suggestion handshake (1–1½ days).**
Insert the reasoning layer. In the Worker handler, assemble the context snapshot, call the agent, and if it returns a proposal, call `handle.ehr.context.suggestWriteback({ entity, fields, notification, onGranted, onDenied, onTimeout, onInvalidated })`. Implement `onGranted` to perform the real `wb.ehr.encounter.update(...)`. Correctly handle the **10-second handle TTL**: check `handle.hub?.isValid()`, register `onInvalidated`, and reason about the three invalidation causes (`ttl_expired`, `context_invalidated`, `superseded`). Deliverable: the full loop working — encounter opens, agent reasons, provider is offered a suggestion, provider grants, EHR updates. Plus a short written treatment of what your code does when the handle expires mid-reasoning.

**M6 — Closing the UI loop (½ day).**
Have the Worker publish its finding via `worker.workerState.write('carePilotFinding', ...)`; have the UI app subscribe with `sdk.workerState.on(...)` to render the agent's rationale and evidence. Attach a `launchPayload` to the notification and consume it in the UI with `sdk.consumeLaunchContext()` so that tapping the notification deep-links the provider to the relevant finding. Deliverable: tapping the notification opens the sidebar pre-loaded with the correct finding.

**M7 — The Solution Engineer's artifact (½ day).**
Everything above was for you. This milestone is for the customer. Produce a **five-minute demo script** and a **one-page architecture explainer** that a non-engineer buyer could follow, explicitly mapping each thing you built to a Vim commercial concept (see §6). Deliverable: the script + explainer, plus a recorded dry-run of you presenting it.

---

## 5. Engineering practices (graded, not optional)

- **Secrets discipline.** `CLIENT_SECRET` is server-only and exchanged in a server route (`/api/auth/token`); `NEXT_PUBLIC_*` vars are the only client-visible config. If your agent calls an LLM, the model key lives behind your backend, never in the iframe. A single leaked secret in client code fails the milestone regardless of everything else — this is the healthcare-software equivalent of a hard stop.
- **Type safety as a habit.** Use the SDK's TypeScript types and Zod schemas for every entity you touch. Your agent's proposal object must be a declared type. "It compiled" is the floor, not the goal.
- **Correctness under expiry.** Any code holding a Worker handle must assume it can die in 10 seconds. Defensive handle-validity checks are part of the grade.
- **The provider is sovereign.** No silent writes. Every write is preceded by a permission the clinician can refuse, and refusal must be a clean no-op with no residue in the chart.

---

## 6. The Solution Engineer's lens — mapping code to commerce

This section is the reason the project exists. For each SDK mechanism, hold the commercial translation in your head; you will use these sentences in real rooms.

| What you built | The Vim product/idea it embodies | What you can now say to a prospect |
| --- | --- | --- |
| Worker fires on `encounter_open` | Care Insights surfacing at the point of care | "It works inside the visit, not in a separate portal." |
| Agent reasoning over context | The "actionable intelligence" pillar; suspect conditions / gap logic | "Your rules, your data — we run them in-workflow." |
| `suggestWriteback` + `onGranted` | ICD-10 / CPT-II writeback with clinician control | "Nothing touches the chart unless the provider taps yes." |
| One app across EHRs via the extension model | The consistency moat | "Write once; it runs on athena, eCW, Elation, and the rest." |
| `fields` gating + `debounceMs` | Non-disruptive design; the engagement problem from the product strategy | "We only interrupt when there's something worth interrupting for." |
| Worker → UI `workerState` + launch context | The proactive-notification + pull-panel UX of the real product | "The provider is nudged, not nagged, and can dig in when they choose." |

When you can demo CarePilot *and* speak this table fluently, you have converted two weeks of passive onboarding into an active capability: you can walk into a discovery call, hear a use case, and prototype it with Claude Code before the meeting ends. That is the bar for a Vim Solution Engineer.

---

## 7. Working with Claude Code (recommended method)

Claude Code is your pair-engineer for this build. Use it deliberately, not as an oracle:

1. **Seed it with ground truth.** Point it at the four SDK doc pages before generating anything, and instruct it to prefer the documented API surface over its own priors. The SDK is niche; assume its training memory is thin and make the docs authoritative.
2. **Decompose by milestone.** Ask it to scaffold M1 alone, verify against a real event payload, then proceed. Do not let it generate M1–M6 in one shot; you will learn nothing and debug everything.
3. **Make it justify API choices.** When it uses `context.onChange` vs `workflow.on`, or `initVimSDK` vs `initWorkerVimSDK`, ask *why*. If its answer doesn't match §2, one of you is wrong — find out which.
4. **Red-team the write path.** Explicitly ask Claude Code to audit your code for any path that writes without permission, and for handle-expiry bugs. Treat it as a reviewer, not just an author.
5. **Keep a project log.** Have it help you maintain a running log of decisions and dead-ends; you'll mine this for the M7 customer artifact.

A caution worthy of a computer-science seminar: an AI collaborator will confidently produce plausible SDK calls that do not exist. Your defense is the documentation and the compiler. Verify method names and event keys against the docs and the TypeScript types; do not merge code you cannot trace to a real API. This habit — trust, but verify against the source — is the same discipline that keeps a clinical writeback safe.

---

## 8. Deliverables & assessment

Submit a repository plus a short portfolio. Weighting:

- **The working loop (M5) — 30%.** Observe → reason → suggest → gated write, end to end.
- **Permission & safety correctness (M3, M5, §5) — 25%.** No silent writes; clean refusal; secrets discipline; handle-expiry correctness.
- **Correct use of the SDK model (M1–M4, M6) — 20%.** Right primitive for the right job; typed entities; Worker↔UI state.
- **The SE customer artifact (M7) — 15%.** Can a buyer understand it? Is the code-to-commerce mapping fluent?
- **Engineering craft & project log — 10%.** Types, structure, and the quality of your reasoning trail.

**Stretch extensions (ungraded, for the ambitious):**
- Swap the rules agent for an LLM-backed one behind a server endpoint, and compare demo feel.
- Add a second Worker handler on `chart_open` that pre-fetches patient alerts via the Entity API and pushes a summary notification with an action button.
- Instrument a crude "provider acceptance rate" metric (grants ÷ suggestions) — the same north-star logic as the real product's "right care-team action."

---

## 9. Closing note

The healthcare-technology industry is littered with clinically brilliant software that failed because it disrupted the visit, or wrote to the chart in ways clinicians didn't trust. The entire architecture you just studied — headless observation, gated suggestion, one-tap refusal, one app across many EHRs — is a set of hard-won answers to those failures. Building CarePilot is how you come to *understand* those answers rather than merely repeat them. Once you do, you will not be pitching a feature list to your customers; you will be showing them, in code, why Vim's shape is the correct shape. Build it well.
