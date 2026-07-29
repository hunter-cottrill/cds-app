# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

This is currently a **spec-only repository**: it contains a single document, [Vim_SDK_Project_CarePilot.md](Vim_SDK_Project_CarePilot.md), which is a course project brief (not code). There is no `package.json`, no git history, and no build/lint/test tooling yet. If you are invoked here, you are most likely being asked to **scaffold or implement the project described in that spec**, so read it in full before writing any code — it is the source of truth for architecture, milestones, and grading constraints.

The spec is for **Project 1 — CarePilot**, a Vim App SDK teaching project for Solution Engineers: an agentic, in-EHR point-of-care assistant built on `@vimconnect/app-sdk` (TypeScript/React/Next.js). The pedagogical goal is not a polished product — it's internalizing why the Vim SDK's architecture (headless Worker apps, permission-gated writeback, one integration across many EHRs) is shaped the way it is.

## Once code exists

The spec assumes (M0/M1) a Next.js project with:
```
npm install @vimconnect/app-sdk zod
```
There is no existing lint/build/test config to defer to — when you scaffold the project, set up the standard Next.js/TypeScript scripts (`dev`/`build`/`lint`) and follow whatever conventions you establish, since none exist yet. Don't invent commands beyond what you actually configure.

## Core architecture (from the spec — required reading before writing SDK code)

**Execution model:** Vim Connect is a Chrome extension that injects a **Vim Hub** sidebar into web-based EHRs. Your app loads as an iframe inside that hub and talks to the extension via `@vimconnect/app-sdk` over a `MessageChannel`. The core SDK is fetched at runtime from a CDN, not bundled — this is what lets one app run unmodified across 11+ EHRs (athena, eCW, Elation, etc.), because the extension normalizes each EHR into one common event/entity model.

**Two SDK entry points — do not conflate them:**
- **UI app** — `initVimSDK()`. Runs visibly in the sidebar. *Subscribes* to events: `sdk.ehr.workflow.on(...)`, `sdk.ehr.context.onChange(...)`.
- **Worker app** — `initWorkerVimSDK()`. Runs headlessly (hidden offscreen document), no UI. *Registers* handlers: `worker.ehr.context.register(...)`, which receive a short-lived, scoped `handle` per context change. Workers are the correct home for background reasoning, proactive notifications, and AI assistants that process context and suggest documentation.

CarePilot is a **Worker-first agent with a thin UI companion** — the Worker observes/reasons/proposes; the UI is a pull-based panel for reviewing rationale, not the primary loop.

**Four EHR-connectivity primitives:**
1. **Workflow Events** — one-shot events (e.g. `chart_open`).
2. **Context** — continuously-updating state (e.g. `encounter_open:encounter`).
3. **Entity API** (`sdk.ehr.api.*`) — on-demand reads (e.g. problem list, demographics) that aren't part of the pushed context.
4. **Writeback** — permission-gated writes back into the EHR.

**Writeback ceremony (non-negotiable — no shortcuts):**
`getCapability('update')` → inspect `disruptive`/`permissionState` → `requestPermission('update')` if `requestable` → `update(...)` only if `hasPermission('update')`. Handle `ENTITY_NOT_IN_CONTEXT`, `OPERATION_NOT_CONFIGURED`, `PERMISSION_REQUIRED`. For agent-driven suggestions, use the Worker handshake instead: `handle.ehr.context.suggestWriteback({ entity, fields, notification, onGranted, onDenied, onTimeout, onInvalidated })`, and only perform the real `wb.ehr.encounter.update(...)` inside `onGranted`.

**Worker handle lifecycle:** every handle has a **10-second TTL**. Any code holding one must check `handle.hub?.isValid()`, register `onInvalidated`, and correctly branch on the three invalidation causes: `ttl_expired`, `context_invalidated`, `superseded`. Treat this as a correctness requirement, not an edge case.

**Worker ↔ UI state bridge:** the Worker publishes findings via `worker.workerState.write('carePilotFinding', {...})`; the UI subscribes via `sdk.workerState.on('carePilotFinding', ...)`. Notifications carry a `launchPayload`, consumed in the UI via `sdk.consumeLaunchContext()` to deep-link into the relevant finding.

## The agent contract

The "agent" is a reasoning layer invoked inside the Worker handler. Regardless of what's behind it (LLM call or rules table), it must produce a **typed proposal**: `{ finding, rationale, evidence[], proposedWriteback: { entity, fields } }`. The contract between agent and EHR (safe, gated, typed) is what's graded — not the sophistication of the inference. A clean rules-based agent with a flawless permission handshake scores higher than a clever LLM with an unsafe write.

## Non-negotiable engineering constraints

- **Secrets discipline.** `CLIENT_SECRET` is server-only, exchanged via a server route (e.g. `/api/auth/token`). Only `NEXT_PUBLIC_*` vars are client-visible. Any LLM key used by the agent must live behind a backend, never in the iframe/client bundle. A leaked secret in client code is treated as an automatic fail regardless of anything else.
- **No silent writes.** Every writeback is preceded by a permission the clinician can refuse; refusal must be a clean no-op with no residue in the chart. There is no code path where CarePilot writes without passing through `suggestWriteback` and an explicit `onGranted`.
- **Type safety.** Use the SDK's TypeScript types and Zod schemas for every entity touched; the agent's proposal object must be a declared type.
- **Verify SDK calls against real docs/types, not model priors.** The SDK surface is niche — do not merge code referencing an SDK method or event key you can't trace to the actual docs or TypeScript types.

## Milestone order (build in this sequence; each depends on the last)

M0 environment/mental model → M1 minimal UI app + `chart_open` logging → M2 subscribe to `encounter_open:encounter` + one Entity API enrichment → M3 hand-rolled permission-gated write (full ceremony, all three error codes) → M4 move observation into a Worker (`fields`/`debounceMs` gating) → M5 agent + `suggestWriteback` handshake + handle-TTL correctness → M6 Worker→UI `workerState` bridge + launch context deep-link → M7 non-engineer-facing demo script + architecture explainer.

Do not jump ahead or generate multiple milestones at once — each has its own verifiable deliverable (a screenshot, recording, or written justification) described in the spec.
