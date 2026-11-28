# VeilOps — Zero-Trust Support-to-Engineering Triage Workspace

*   **Author:** farhan
*   **Status:** Implemented (2026-11-29)
*   **Date:** 2026-11-28

--------------------------------------------------------------------------------

## Overview

VeilOps is a browser-based support-to-engineering triage desk built for the Google Firebase `#BuildHybridAI` 2026 hackathon (Web/Chrome category, submission deadline Nov 30, 2026 at 22:00 UTC).

Support engineers and developers drop messy customer tickets, stack traces, and error screenshots into a local browser vault. Deterministic JS scrubbers combined with on-device Gemini Nano (`InferenceMode.ONLY_ON_DEVICE`) extract a structured incident card and strip secrets, customer identifiers, and screenshots inside the browser (`0 bytes` of raw data or images sent over the network, working offline in IndexedDB). After a quick human seal review, only the scrubbed JSON packet escalates to Cloud Gemini (`gemini-3.8-flash` via `InferenceMode.ONLY_IN_CLOUD`, guarded by Firebase App Check) for cross-incident root-cause correlation, remediation runbooks, and draft customer replies. Returned placeholder tokens are swapped back to real entity names only inside the browser.

## The Problem

Support teams and engineers paste raw production logs, customer bug reports, JWTs, API keys, and error screenshots directly into cloud LLM tools every day, leaking customer PII and credentials to external APIs. Conversely, a purely on-device small language model (such as Gemini Nano in Chrome with a ~4,000-token single-turn window) cannot retain historical incident context, correlate patterns across past outages, or generate long multi-step remediation plans.

Using Firebase AI Logic's `InferenceMode.PREFER_ON_DEVICE` naively on raw inputs does not solve this: on unsupported browsers (Firefox, Safari, or Chrome without local model weights downloaded), `PREFER_ON_DEVICE` silently sends unscrubbed secrets and raw screenshots to the cloud. A winning hybrid architecture must enforce a hard zero-egress boundary on raw inputs everywhere while still using Cloud Gemini where cross-incident reasoning adds clear value.

## Goals

*   **Zero Raw Egress Invariant:** Guarantee `0 bytes` of raw ticket text, unmasked secrets, or raw screenshot pixels leave the browser—both on Chrome with Gemini Nano and on unsupported browsers via local deterministic fallback.
*   **Genuine Hybrid Capability Split:** Use on-device Gemini Nano (`ONLY_ON_DEVICE`) strictly for single-turn structured extraction, semantic PII detection, and local screenshot text extraction within a `<= 1,500`-token compressed text budget, while Cloud Gemini (`ONLY_IN_CLOUD`, `gemini-3.8-flash`) handles cross-incident correlation and runbook generation.
*   **Verifiable Hybrid Telemetry Without Dev-Console Clutter:** Present a 3-step product interface (Capture -> Seal Gate -> Diagnose & Act) while exposing `result.response.inferenceSource`, raw vs. scrubbed byte counts, and Firebase App Check state inside a compact Privacy Receipt on each incident.
*   **Offline Capture & Queueing:** Support capturing, scrubbing, and locally triaging incidents with zero network connectivity using IndexedDB, queueing sealed packets for Cloud escalation once connectivity returns.
*   **Browser-Safe Local Re-Hydration:** Re-hydrate cloud-returned placeholder tokens (such as `[[CUSTOMER_A]]`) locally via XSS-safe React text segments rather than raw HTML injection.
*   **Deadline-Realistic Delivery:** Ship a working, App-Check-enforced Firebase Hosting deployment, public repository, 3 synthetic sample incidents with pre-seeded Firestore history, and a `<= 3`-minute demo video before Nov 30, 2026 at 22:00 UTC.

## Non-Goals

*   **Android or iOS Clients:** Out of scope because the connected Android test device (`Daria DM-B50104`, LineageOS 15) lacks Google AICore, preventing verifiable on-device execution on mobile hardware.
*   **Pixel-Level Image Redaction:** Out of scope; raw screenshots stay quarantined in IndexedDB and are never uploaded to Cloud Storage or Cloud Gemini.
*   **`PREFER_ON_DEVICE` on Real User Data:** Prohibited because silent fallback on browsers without Nano leaks raw inputs. (`PREFER_ON_DEVICE` is isolated to an optional synthetic-sample routing test.)
*   **Multi-Tenant Teams, OAuth Onboarding, or Vector Search:** Out of scope for the 55-hour window; replaced by Firebase Anonymous Auth and deterministic `errorSignature` / `component` Firestore queries.

## Open Questions

*   **Question 1 (Hardware Gate):** Does Chrome 158 (`158.0.8127.88`) on this Linux host (AMD Cezanne Vega integrated GPU, 14 GiB RAM) download `OptGuideOnDeviceModel` and run text + `768px` image prompts on GPU under `<= 8s`, or does it fall back to slow CPU inference requiring `512px` downscaling and manual screenshot triggers?
*   **Question 2 (Firebase & App Check Provisioning):** Which Firebase project ID will host AI Logic (Gemini Developer API), Firestore, Anonymous Auth, and reCAPTCHA Enterprise App Check, and will Cloud billing or free-tier quotas cover `gemini-3.8-flash` testing?

## Critical User Journeys (CUJs)

### CUJ 1: Local Capture, Scrubbing, and Image Quarantine
*   **Given:** A responder opens VeilOps in Chrome 158 with Gemini Nano ready (either online or offline).
*   **When:** They paste a customer ticket + stack trace and attach an error screenshot containing fake API keys, emails, and a customer organization name.
*   **Then:** Deterministic JS scanners mask keys/emails/IPs first, compress the stack trace, run `ONLY_ON_DEVICE` text and downscaled screenshot extraction in separate flat-schema turns, re-scrub Nano's JSON output to catch echoed secrets, quarantine the raw image in IndexedDB, and display a Seal Gate Incident Card with inline entity chips and a Privacy Receipt showing `0 B` raw egress and `inferenceSource` on-device.

### CUJ 2: Cloud Escalation, Cross-Incident Correlation, and Local Re-Hydration
*   **Given:** A sealed incident packet is approved at the Seal Gate and the browser is online with Firebase App Check active.
*   **When:** The responder triggers Cloud Diagnose.
*   **Then:** VeilOps queries Firestore for up to 5 sanitized historical incidents matching the same `errorSignature` or `component`, sends only the scrubbed packet and sanitized history to `gemini-3.8-flash` (`ONLY_IN_CLOUD`), renders the returned root-cause analysis, remediation runbook, and customer reply with placeholders locally swapped back to real entity names in React segments, and saves only the sanitized packet to Firestore.

### CUJ 3: Unsupported Browser or Blocked App Check Degradation
*   **Given:** A judge opens the live URL in Firefox, Safari, Chrome without Nano weights, or a browser with an ad-blocker blocking reCAPTCHA Enterprise.
*   **When:** They submit an incident or trigger Cloud Diagnose.
*   **Then:** Local triage still runs with `0 B` raw egress using the deterministic local scrubber and heuristic entity detector (with an honest notice that screenshot AI extraction requires Chrome On-Device AI); if App Check is blocked by an extension, local triage remains functional and Cloud Diagnose shows an explicit remediation message asking the user to disable the shield for cloud attestation.

## Technical Plan (Architecture)

VeilOps is a client-only React + TypeScript + Vite single-page application deployed on Firebase Hosting. A strict type-level and storage-level boundary separates raw user data (which remains inside browser memory and a local IndexedDB store) from sanitized structured packets (which cross the network to Cloud Gemini and Firestore under Firebase App Check).

### System Data Flow & Trust Boundary

```text
+-----------------------------------------------------------------------------+
| BROWSER (Zero Raw Egress Zone — Works Offline)                              |
|                                                                             |
|  [Ticket + Stack Trace] ---> [Trace Compressor (<=1,500 tok)]               |
|                                      |                                      |
|                                      v                                      |
|                            [Pass 1: Deterministic Scrub]                    |
|                                      |                                      |
|         +----------------------------+----------------------------+         |
|         | Chrome w/ Nano ready       | Unsupported / Nano fails   |         |
|         v                            v                            |         |
|  [Pass 2a: Nano Text]       [Local Heuristic Entity Fallback]     |         |
|   (ONLY_ON_DEVICE)                   |                            |         |
|         |                            |                            |         |
|  [Screenshot <=768px] -> [Pass 2b: Nano Image (ONLY_ON_DEVICE)]   |         |
|         |                            |                            |         |
|         +-------------+--------------+                            |         |
|                       v                                           |         |
|             [Pass 3: Deterministic Post-Scrub]                    |         |
|                       |                                           |         |
|          +------------+-------------+                             |         |
|          v                          v                             |         |
|  [IndexedDB: veil_vault]    [Seal Gate UI + Privacy Receipt]      |         |
|   - rawText, rawImageBlob    - inline [[TOKEN]] chips             |         |
|   - VaultMap (per incident)  - inferenceSource & 0 B raw proof    |         |
|   - offline queue            - explicit "Approve & Diagnose"      |         |
+-------------------------------------+---------------------------------------+
                                      | ONLY SanitizedIncidentPacket (JSON)
                                      | Guarded by Firebase App Check + Auth
======================================v=======================================
CLOUD NETWORK BOUNDARY (Online Only)
                                      |
          +---------------------------+---------------------------+
          v                                                       v
  [Firestore: /incidents]                             [Firebase AI Logic]
   - Query top 5 matching                              gemini-3.8-flash
     errorSignature / component                        (ONLY_IN_CLOUD)
   - Store sanitized packet only                              |
          |                                                   |
          +---------------------->+---------------------------+
                                  v
                     [Sanitized RCA + Runbook + Reply]
                                  |
==================================v===========================================
BROWSER (Local Re-Hydration)
                                  |
                                  v
            [Case-Insensitive React Segment Re-Hydrator]
             - Swaps [[TOKEN]] using local VaultMap
             - Renders interactive badges (no raw HTML injection)
```

### Core Modules & Boundaries

1. **Trace Compressor & Image Downscaler (`compressor.ts`)**
   * **Stack Trace Compression:** Strips `node_modules` and runtime-internal vendor frames, keeping the top 12 and bottom 5 application frames plus the primary error header. Computes a deterministic `errorSignature` hash (normalized error class + top app frame) for Firestore correlation and caps text sent to Nano at `<= 1,500` tokens.
   * **Image Preparation:** Resizes dropped screenshots on an offscreen `<canvas>` to max `768px` on the longest edge as JPEG (`0.75` quality), or `512px` if CPU fallback is active. The raw blob is saved strictly in IndexedDB and never attached to cloud requests.

2. **Three-Pass Privacy Engine (`vault.ts`, `scrubber.ts`, `nanoExtractor.ts`)**
   * **Branded Types:** Separates `RawText`, `SealedText`, and `VaultMap` (`Record<PlaceholderId, string>`) at compile time so un-scrubbed strings cannot be passed to Cloud Gemini or Firestore helpers. `VaultMap` is scoped per `incidentId` to prevent cross-incident token collisions.
   * **Pass 1 (Deterministic Pre-Scrub, `< 5ms`):** Escapes any user-entered `[[...]]` sequences first to prevent placeholder-injection spoofing. Detects and replaces structured secrets and PII (`sk_live_`, `AIza`, `ghp_`, `AKIA`, JWT `eyJ...`, `Bearer` headers, DB connection URIs, emails, IPv4/IPv6, phone/SSN) plus context-keyed high-entropy strings (requiring proximity to keywords such as `token`, `secret`, `password`, `auth`, `key`, or `cookie` so git commit SHAs and UUIDs do not trigger false positives).
   * **Pass 2 (On-Device Gemini Nano via `InferenceMode.ONLY_ON_DEVICE`):**
     * **Text Turn:** Sends compressed, Pass-1-scrubbed text with a flat `Schema.object` (`headline`, `component`, `severity` enum, `suspectedCause`, `semanticEntities: string[]`) to catch semantic PII that regex misses (customer names, company names, internal service codenames, SLA references).
     * **Screenshot Turn (Isolated):** When an image is attached, runs a separate single-turn `ONLY_ON_DEVICE` call on the resized JPEG with a flat `Schema.object` (`visualHeadline`, `suspectedComponent`, `visibleSensitiveEntities: string[]`) to stay inside Nano's ~4,000-token window.
     * Records `result.response.inferenceSource` on every turn for the incident's Privacy Receipt.
   * **Pass 3 (Deterministic Post-Scrub):** Applies every entity in `semanticEntities` and `visibleSensitiveEntities` *and* re-runs Pass 1 regex/entropy across all string fields of Nano's output. This blocks secrets read from screenshots from leaking into `headline` or `visualHeadline`.
   * **Zero-Egress Browser Fallback:** If on-device Nano is unavailable, disabled, or times out, Pass 2 falls back to a local JS heuristic entity matcher (capitalized organization/person patterns near ticket salutation/customer markers). Raw egress stays `0 bytes`. A separate "Hybrid Routing Test" button on pre-loaded synthetic incidents exercises `InferenceMode.PREFER_ON_DEVICE` so judges can observe SDK fallback and `inferenceSource` transitions safely.

3. **Local Persistence & Offline Queue (`localVaultStore.ts`)**
   * Uses a dedicated browser IndexedDB database (`veil_vault`) completely separate from Firestore's SDK cache so raw tickets, `rawImageBlob`, and `VaultMap` can never be synced to Firestore by mistake.
   * Tracks local incident states: `CAPTURED_LOCAL`, `SEALED_READY`, `QUEUED_FOR_CLOUD` (when offline), and `DIAGNOSED`.

4. **Cloud Correlation, App Check & Local Re-Hydration (`firebaseClient.ts`, `cloudDiagnose.ts`, `rehydrate.ts`)**
   * **App Check & Auth Decoupling:** Initializes Firebase Anonymous Auth and Firebase App Check (`ReCaptchaEnterpriseProvider` in production; `FIREBASE_APPCHECK_DEBUG_TOKEN` strictly gated under `import.meta.env.DEV`) lazily for Cloud actions only. Local capture, scrubbing, and IndexedDB queueing succeed even if an ad-blocker blocks `enterprise.js`.
   * **Cross-Incident Lookup:** Queries Firestore `incidents` for up to 5 sanitized documents matching `errorSignature` (falling back to `component`), ordered by `createdAt` descending.
   * **Cloud Diagnosis (`InferenceMode.ONLY_IN_CLOUD`, `gemini-3.8-flash`):** Sends only the `SanitizedIncidentPacket` and up to 5 sanitized historical summaries with instructions to preserve `[[TOKEN]]` placeholders verbatim. Returns structured JSON (`rootCause`, `matchedPatternNote`, `remediationSteps[]`, `customerReplyDraft`).
   * **Local Re-Hydration:** Parses `[[TOKEN]]` case-insensitively (also tolerating accidental backticks around tokens) and builds React elements mixing plain text nodes and styled re-hydrated badges showing the original value on hover (`dangerouslySetInnerHTML` is prohibited).

### Data Schemas

* **Local IndexedDB Record (`veil_vault.incidents`):**
  * `incidentId: string`, `createdAt: number`, `status: LocalStatus`
  * `rawText: RawText`, `rawImageBlob?: Blob`
  * `vaultMap: Record<string, string>` (e.g., `"[[KEY_1]]": "sk_live_..."`)
  * `sanitizedPacket: SanitizedIncidentPacket`
  * `telemetry: { textInferenceSource?: string; imageInferenceSource?: string; rawBytesBlocked: number; scrubbedBytesSent: number; appCheckStatus: string }`
* **Firestore Document (`/incidents/{incidentId}` — Sanitized Only):**
  * `ownerUid: string`, `errorSignature: string`, `component: string`, `severity: "SEV1" | "SEV2" | "SEV3"`
  * `headline: SealedText`, `sanitizedSummary: SealedText`, `visualSummary?: SealedText`, `redactedEntityTypes: string[]`
  * `diagnosisSummary?: SealedText`, `isSeedDemo: boolean`, `createdAt: Timestamp`
  * **Firestore Rules Invariant:** Require authenticated `request.auth.uid == resource.data.ownerUid` (or `isSeedDemo == true` for read-only pre-seeded patterns) and explicitly allowlist only sanitized fields (`keys().hasOnly(...)`) so `rawText`, `vaultMap`, and `rawImageBlob` are rejected server-side.

### UI Architecture (3-Step Triage Desk)

* **Capture Panel:** Paste raw ticket/logs, drop screenshot, or load one of 3 synthetic sample incidents (including a sample DevTools/Slack screenshot with fake credentials).
* **Seal Gate Card:** Clean human-readable incident summary with inline clickable `[[TOKEN]]` chips, an expandable "Inspect Wire Payload" drawer for verification, and a compact **Privacy Receipt** pill (`inferenceSource`, `0 B` raw egress, App Check state).
* **Diagnose & Act Panel:** Shows matched historical patterns, locally re-hydrated root cause, numbered remediation steps, and a copyable re-hydrated customer reply. Includes an explicit offline queue badge and an actionable banner if an ad-blocker blocks App Check.

## Alternatives Considered

### Alternative A: Native Android App (Kotlin + Google AICore)

*   **Pros:** Eligible for the Best Android App category; native AICore integration for on-device Gemini Nano on supported flagship phones.
*   **Cons:** Connected physical hardware (`Daria DM-B50104`, MediaTek `mt6877`, LineageOS 15) does not have `com.google.android.aicore` installed and is not an AICore-allowlisted device, making local execution impossible to run or record before the deadline.
*   **Reason for Rejection:** Rejected by author: cannot execute or verify on-device Gemini Nano on available mobile hardware within the 55-hour timeline.

### Alternative B: Offline Notes / Personal Document Summarizer

*   **Pros:** Simple single-turn text summarization matches Gemini Nano's smallest prompt pattern and builds quickly.
*   **Cons:** Directly reproduces Firebase AI Logic's own introductory blog/documentation tutorial, giving weak differentiation on Quality of the Idea and lacking a clear security or architectural boundary requiring both local and cloud inference.
*   **Reason for Rejection:** Rejected by author: insufficient originality to compete against top Devpost entries.

### Alternative C: CaseShield (Clinical, Legal, or HR Intake Triage)

*   **Pros:** High-sensitivity domain with clear emotional stakes for keeping raw intake records local before cloud pattern matching.
*   **Cons:** Requires accurate domain-specific clinical/legal scrubbing heuristics and multi-record historical datasets that carry higher fabrication risk and validation overhead inside a 55-hour build window.
*   **Reason for Rejection:** Rejected by author: developer/support incident triage allows more verifiable deterministic regex/entropy scrubbing and realistic synthetic multi-record stack-trace history within the deadline.

### Alternative D: Using `InferenceMode.PREFER_ON_DEVICE` Directly on Raw User Input

*   **Pros:** Requires minimal routing code—one `getGenerativeModel` call handles Chrome Nano and falls back automatically on Firefox, Safari, or un-downloaded Chrome.
*   **Cons:** Silently ships unscrubbed raw tickets, credentials, and screenshots to Cloud Gemini whenever the browser lacks local Nano weights, breaking the core zero-egress promise.
*   **Reason for Rejection:** Rejected by author: silent cloud fallback on raw PII is a security failure; isolated `PREFER_ON_DEVICE` to synthetic sample routing verification only.

### Alternative E: Using Firestore `persistentLocalCache` for Raw Vault + `PREFER_IN_CLOUD` for Cloud Diagnose

*   **Pros:** Reduces code by using a single Firestore SDK for offline storage and letting `PREFER_IN_CLOUD` handle offline Phase 2 calls automatically.
*   **Cons:** Mixing raw secrets/screenshots into Firestore's cache increases the risk of accidental cloud sync if a field filter slips, while `PREFER_IN_CLOUD` offline would route multi-incident correlation requests to a 4,000-token single-turn local model.
*   **Reason for Rejection:** Rejected by author: isolated `veil_vault` IndexedDB enforces hard storage separation, and `ONLY_IN_CLOUD` paired with explicit offline queueing avoids degraded multi-record reasoning.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:** Raw data and `VaultMap` never leave memory or IndexedDB; placeholder injection is escaped before Pass 1; React re-hydration forbids `dangerouslySetInnerHTML`; App Check is enforced on both Firebase AI Logic and Firestore in production.
*   **Performance & Latency:** Pass 1 deterministic scrub runs in `< 5ms`; compressed text prompts stay `<= 1,500` tokens and screenshots at `<= 768px` (`512px` CPU fallback mode) with an explicit timeout (`20s`) before offering deterministic local fallback so the UI never freezes on AMD Vega CPU fallback.
*   **Resilience & Rollback:** Offline work queues cleanly in IndexedDB; blocked App Check degrades only Cloud Diagnose with clear user recovery instructions without disrupting local triage.

## Detailed Implementation Plan

All implementation happens inside `/home/farhan/buildHybridAI` as a new Vite + React + TypeScript application. During execution, authoring `firestore.rules` must be delegated to the `firestore-rules-author` subagent.

### Target Files to Create/Modify

#### 1. `package.json` (Create)
*   **Type / Scope:** Project manifest and scripts.
*   **Proposed Changes:** Declare `react`, `react-dom`, `firebase` (`>=12.5.0`), and `lucide-react` as runtime dependencies; `typescript`, `vite`, `@vitejs/plugin-react`, `vitest`, `@testing-library/react`, `jsdom`, `fake-indexeddb`, and `eslint` as dev dependencies; and scripts for `dev`, `build`, `lint`, and `test`.
*   **Rationale:** Pins a Firebase Web SDK version supporting `firebase/ai` hybrid inference (`InferenceMode`, `inferenceSource`) and configures local unit testing without needing live cloud credentials.

#### 2. `tsconfig.json`, `vite.config.ts`, `index.html` (Create)
*   **Type / Scope:** Build, TypeScript compiler, and HTML entrypoint configuration.
*   **Proposed Changes:** Enable TypeScript `strict: true` and `@/*` path aliases; configure Vite React plugin and Vitest `jsdom` environment; create `index.html` with viewport/title metadata and root mount.
*   **Rationale:** Enforces compile-time separation between `RawText` and `SealedText` branded types and enables fast local test runs.

#### 3. `.env.example`, `.gitignore`, `firebase.json`, `.firebaserc`, `firestore.indexes.json` (Create)
*   **Type / Scope:** Environment template and Firebase deployment configuration.
*   **Proposed Changes:** Document required `VITE_FIREBASE_*` and `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` variables in `.env.example`; ignore `.env.local`, `dist`, and `node_modules` in `.gitignore`; configure Firebase Hosting (`public: "dist"`, SPA rewrite) and Firestore rule/index references in `firebase.json`; define composite indexes on `(errorSignature, createdAt DESC)` and `(component, createdAt DESC)` in `firestore.indexes.json`.
*   **Rationale:** Ensures one-command Firebase Hosting deployment and indexed top-5 cross-incident Firestore queries without shipping secrets into git.

#### 4. `firestore.rules` (Create — delegate authoring to `firestore-rules-author`)
*   **Type / Scope:** Cloud Firestore security rules.
*   **Proposed Changes:** Require `request.auth != null` (Anonymous Auth); permit reads on `isSeedDemo == true` or `request.auth.uid == resource.data.ownerUid`; allow writes only when `ownerUid == request.auth.uid` and `request.resource.data.keys().hasOnly(...)` restricts fields strictly to the sanitized incident schema (rejecting `rawText`, `vaultMap`, or `rawImageBlob`).
*   **Rationale:** Provides server-side defense-in-depth so un-scrubbed fields can never be persisted to Firestore even if a client call is malformed.

#### 5. `src/domain/types.ts` (Create)
*   **Type / Scope:** Core TypeScript domain contracts and branded types.
*   **Proposed Changes:** Define branded `RawText` and `SealedText` types, `VaultMap`, `LocalStatus` (`CAPTURED_LOCAL`, `SEALED_READY`, `QUEUED_FOR_CLOUD`, `DIAGNOSED`), `SanitizedIncidentPacket`, `VaultRecord`, `CloudDiagnosisResult`, `PrivacyTelemetry`, and `SyntheticSample`.
*   **Rationale:** Makes passing raw un-scrubbed user text to Cloud or Firestore helpers a TypeScript compile error.

#### 6. `src/engine/compressor.ts` (Create)
*   **Type / Scope:** Trace compression, signature hashing, and screenshot downscaling.
*   **Proposed Changes:** Export `compressTicketAndTrace(raw: RawText)` (strips `node_modules`/vendor stack frames, keeps top 12 + bottom 5 app frames, caps output `<= 1,500` tokens), `computeErrorSignature(text)` (deterministic hash of normalized error class + top app frame), and `downscaleImageToJpeg(blob, maxEdge = 768)` using offscreen `<canvas>` with a `512px` fallback parameter.
*   **Rationale:** Prevents exceeding Gemini Nano's ~4,000-token single-turn window and limits image payload overhead on integrated GPUs.

#### 7. `src/engine/scrubber.ts` (Create)
*   **Type / Scope:** Deterministic Pass 1/Pass 3 secret & PII scrubber and local heuristic fallback.
*   **Proposed Changes:** Export `escapeUserPlaceholders(raw)`, `scrubStructuredSecrets(text, existingVault)` (detecting `sk_live_`, `AIza`, `ghp_`, `AKIA`, JWTs, `Bearer` headers, DB URIs, emails, IPs, phones/SSNs, and context-keyed high-entropy tokens near `token`/`secret`/`key`/`auth`/`password`/`cookie` while ignoring git SHAs/UUIDs), `maskEntityList(text, entities, existingVault)` (for Nano-extracted semantic entities in Pass 3), and `extractHeuristicEntities(text)` (deterministic fallback when Chrome Nano is unavailable).
*   **Rationale:** Guarantees `0 B` raw egress on every browser, blocks placeholder-injection spoofing, and ensures secrets read by Nano from screenshots are masked before leaving the browser.

#### 8. `src/engine/nanoExtractor.ts` (Create)
*   **Type / Scope:** Firebase AI Logic on-device Gemini Nano client (`ONLY_ON_DEVICE` + synthetic routing probe).
*   **Proposed Changes:** Export `checkNanoAvailability()` (probes `LanguageModel` / `firebase/ai` availability), `extractTextWithNano(ai, compressedSealedText, timeoutMs = 20000)` using `InferenceMode.ONLY_ON_DEVICE` and flat `Schema.object`, `extractScreenshotWithNano(ai, downscaledJpeg, timeoutMs = 20000)` as a separate single-turn `ONLY_ON_DEVICE` call, and `runSyntheticHybridProbe(ai, sampleText)` using `InferenceMode.PREFER_ON_DEVICE` strictly on synthetic sample inputs. Each returns `inferenceSource` alongside parsed JSON.
*   **Rationale:** Isolates text and image turns inside Nano's limits, avoids UI hangs on slow CPU fallback via explicit timeout, and cleanly separates privacy-enforced `ONLY_ON_DEVICE` from synthetic `PREFER_ON_DEVICE` demonstration.

#### 9. `src/engine/triagePipeline.ts` (Create)
*   **Type / Scope:** Local zero-egress orchestration pipeline.
*   **Proposed Changes:** Export `runLocalTriage(deps, input: { rawText, rawImageBlob?, forceDeterministicOnly? })` executing `Compress -> Pass 1 Scrub -> Pass 2 Nano Text & Optional Screenshot (or Heuristic Fallback) -> Pass 3 Post-Scrub` across all string fields of `SanitizedIncidentPacket`, recording `rawBytesBlocked`, `scrubbedBytesSent = 0`, and `inferenceSource` into `VaultRecord`.
*   **Rationale:** Centralizes the 3-pass sandwich in one testable module so UI components cannot bypass post-scrubbing.

#### 10. `src/engine/rehydrate.ts` (Create)
*   **Type / Scope:** Local placeholder re-hydration segmenter.
*   **Proposed Changes:** Export `rehydrateToSegments(sealedText, vaultMap)` matching `[[TOKEN]]` case-insensitively (with optional surrounding markdown backtick tolerance) and returning an ordered array of `{ kind: "text", value: string } | { kind: "rehydrated", token: string, value: string }`.
*   **Rationale:** Restores real names and keys locally in the browser without `dangerouslySetInnerHTML` XSS exposure.

#### 11. `src/storage/localVaultStore.ts` (Create)
*   **Type / Scope:** Isolated IndexedDB persistence (`veil_vault`).
*   **Proposed Changes:** Export `saveVaultRecord`, `getVaultRecord`, `listVaultRecords`, `deleteVaultRecord`, `listQueuedIncidents`, and `updateIncidentStatus` backed by a dedicated IndexedDB database (`veil_vault`, object store `incidents`) with zero dependency on Firestore.
*   **Rationale:** Guarantees raw tickets, screenshot blobs, and `VaultMap` never touch Firestore's client cache or network queue.

#### 12. `src/cloud/firebaseClient.ts` & `src/cloud/cloudDiagnose.ts` (Create)
*   **Type / Scope:** Lazy Firebase App Check, Auth, Firestore correlation, and `ONLY_IN_CLOUD` reasoning.
*   **Proposed Changes:** `firebaseClient.ts` exports `ensureCloudReady()` which lazily initializes App Check (`ReCaptchaEnterpriseProvider`, or `FIREBASE_APPCHECK_DEBUG_TOKEN` strictly under `import.meta.env.DEV`), signs in anonymously, and surfaces typed `APP_CHECK_BLOCKED` / `OFFLINE` errors without throwing on app boot. `cloudDiagnose.ts` queries top 5 sanitized Firestore docs matching `errorSignature` (or `component`), invokes `gemini-3.8-flash` via `InferenceMode.ONLY_IN_CLOUD` with `SanitizedIncidentPacket` + history, writes the sanitized doc to `/incidents/{incidentId}`, and provides `seedDemoHistoryIfEmpty()`.
*   **Rationale:** Decouples ad-blocker/offline resilience from local triage while enforcing App Check on all cloud AI and Firestore calls.

#### 13. `src/data/syntheticSamples.ts` (Create)
*   **Type / Scope:** Curated synthetic demo incidents and pre-seeded sanitized history.
*   **Proposed Changes:** Export 3 realistic synthetic incidents (including a dynamically rendered `<canvas>` PNG error screenshot containing fake credentials and customer names) plus 4 pre-seeded sanitized Firestore records sharing `errorSignature` values.
*   **Rationale:** Gives judges immediate cross-incident correlation and multimodal secret-scrubbing verification on first load.

#### 14. `src/components/CapturePanel.tsx`, `SealGateCard.tsx`, `DiagnosePanel.tsx`, `PrivacyReceipt.tsx`, `RehydratedText.tsx`, `App.tsx`, `main.tsx`, `styles.css` (Create)
*   **Type / Scope:** 3-step triage desk UI.
*   **Proposed Changes:** Implement the Capture -> Seal Gate -> Diagnose & Act workspace; render inline `[[TOKEN]]` chips and an expandable "Inspect Wire Payload" drawer; tuck `inferenceSource`, `0 B` raw egress, scrubbed payload bytes, and App Check status into `PrivacyReceipt`; render re-hydrated segments safely via `RehydratedText`; handle offline queue triggers and App Check remediation banners; add synthetic "Hybrid Routing Test (`PREFER_ON_DEVICE`)" modal/control.
*   **Rationale:** Delivers a coherent incident-triage product surface rather than a raw developer console while keeping hybrid proof one click away.

#### 15. `src/engine/__tests__/*.test.ts` & `src/storage/__tests__/localVaultStore.test.ts` (Create)
*   **Type / Scope:** Unit and integration test suite.
*   **Proposed Changes:** Add `compressor.test.ts` (frame stripping, token capping, signature stability), `scrubber.test.ts` (structured keys, context-keyed entropy without git-SHA false positives, `[[...]]` injection escaping, post-Nano entity masking), `triagePipeline.test.ts` (mocked Nano echoing screenshot secret caught by Pass 3, offline deterministic fallback), `rehydrate.test.ts` (case-insensitive + backtick matching, HTML-tag safety), and `localVaultStore.test.ts` (IndexedDB CRUD + queue queries via `fake-indexeddb`).
*   **Rationale:** Verifies every privacy invariant and edge case deterministically without requiring live cloud calls.

#### 16. `README.md` (Create)
*   **Type / Scope:** Repository documentation and judge quickstart.
*   **Proposed Changes:** Document architecture, Chrome 139+ Prompt API flags (`chrome://on-device-internals`), Firebase AI Logic + App Check setup steps, and local test/build commands.
*   **Rationale:** Satisfies Devpost's public open-source setup documentation requirement.

### Verification Plan

*   **Hour 0–2 Hardware Gate (Manual in Desktop Chrome 158):** Enable `#prompt-api-for-gemini-nano`, `#prompt-api-for-gemini-nano-multimodal-input`, and `#optimization-guide-on-device-model` (`Enabled BypassPerfRequirement`); verify model load in `chrome://on-device-internals` and benchmark 1,500-token text + `768px` image latency to confirm GPU execution vs. `512px` fallback.
*   **Compilation / Build:** `npm run build` (runs `tsc -b` / strict TypeScript check + Vite production bundle with zero errors).
*   **Unit & Integration Tests:** `npm test` (Vitest across `src/engine/__tests__/` and `src/storage/__tests__/`).
*   **Static Analysis & Linting:** `npm run lint` (`eslint` across `src/`).
*   **Test Coverage Requirement:** `>= 85%` line/branch coverage on `src/engine/` (`compressor.ts`, `scrubber.ts`, `triagePipeline.ts`, `rehydrate.ts`).
*   **E2E / Manual Production Verification:**
    1. Open deployed Firebase Hosting URL in Chrome 158 with Nano enabled: capture sample incident + screenshot offline (DevTools Network tab confirms `0 B` outbound), verify Privacy Receipt shows `on_device`, reconnect, approve Seal Gate, run Cloud Diagnose, confirm `ONLY_IN_CLOUD` + local re-hydration + Firestore sanitized document (zero `vaultMap`/`rawText` fields).
    2. Open live URL in clean Incognito window (App Check production check) and in a browser with uBlock/Firefox (deterministic local shield fallback + actionable App Check banner).

--------------------------------------------------------------------------------

*Drafted with EGM*