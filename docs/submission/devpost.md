# Devpost Submission Draft — VeilOps

> Paste into the Devpost form; edit the links before submitting. Deadlines: submission closes Nov 30, 2026 2:00 PM PST.

## Links to fill in
- **GitHub repo:** https://github.com/armageden/veilops
- **Hosted demo:** (paste Firebase Hosting URL after deploy)
- **Video:** (paste public YouTube link)

## Tagline (≤ 64 chars)
`Support triage with provable zero-egress privacy.`

## Inspiration

Support engineers paste raw customer tickets — API keys, JWTs, customer names — straight into cloud LLM tools daily. Purely on-device models can't correlate incidents or draft replies. Existing "redact-then-LLM" tools ask you to trust a regex.

## What it does

VeilOps is a zero-trust support-to-engineering triage desk:
1. **Local zero-egress capture** — tickets and error screenshots stay in an isolated IndexedDB vault. A 3-pass pipeline compresses stack traces (≤1,500 tokens), deterministically masks structured secrets (API keys, JWTs, Bearer headers, DB URIs, emails, IPs, SSNs, phones, context-keyed high-entropy strings), and runs on-device Gemini Nano (`ONLY_ON_DEVICE`) for semantic entity extraction — with a fully deterministic fallback on unsupported browsers, so raw egress stays **0 bytes everywhere**.
2. **Seal Gate — human review with proof** — inline `[[TOKEN]]` chips, an "Inspect Wire Payload" drawer showing exactly what would leave the browser, and a Privacy Receipt (`inferenceSource`, `0 B` raw egress, App Check state).
 Seal Gate approval is mandatory before anything crosses the network.
3. **Cloud correlation (sanitized only)** — `ONLY_IN_CLOUD` Gemini Flash correlates the scrubbed packet with up to 5 historical incidents from Firestore, returns root cause, runbook, and a draft customer reply. Returned `[[PLACEHOLDER]]`s are re-hydrated **locally in the browser** (React segments, no `innerHTML`).
4. **Verifiable hybrid routing** — `PREFER_ON_DEVICE` is treated as a security hazard and isolated to a synthetic-sample probe so judges can see `inferenceSource` transitions without risking real PII.
5. **Offline-first resilience** — offline capture queues in IndexedDB and auto-escalates on reconnect; App Check blockers degrade only cloud actions with actionable messaging.

## How we used Firebase AI Logic (required)

Imported and called at runtime, not just referenced:
- `src/engine/nanoExtractor.ts` — `getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: { promptOptions: { responseConstraint: Schema.object(...) } } })` for single-turn structured extraction on compressed text and downscaled screenshots; plus an isolated `InferenceMode.PREFER_ON_DEVICE` synthetic routing probe reporting `result.response.inferenceSource`.
- `src/cloud/cloudDiagnose.ts` — `getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: { model: 'gemini-3.8-flash', ... } })` correlates the sanitized packet with Firestore history and writes sanitized-only documents.
- `src/cloud/firebaseClient.ts` — lazy App Check (`ReCaptchaEnterpriseProvider`, debug-token attestation for judging) + Anonymous Auth, decoupled from local triage.

## Challenges we ran into

- Gemini Nano's Prompt API requires a **user gesture** to trigger the model download and session creation — so the app routes first use through the capture button click, and the deterministic shield covers the gap on machines without the model.
- GitHub push protection correctly blocked our **synthetic demo secrets** that matched real Stripe key formats — we reformatted demo fixtures rather than allowlisting them.
- Making App Check work for **judges without reCAPTCHA Enterprise provisioning** — solved with Firebase App Check debug tokens (explicitly accepted), while keeping the production `ReCaptchaEnterpriseProvider` path intact.
- Keeping raw data and `VaultMap` **type-level separated** from anything that crosses the network (branded `RawText`/`SealedText` types), so a malformed call becomes a compile error.

## Accomplishments we're proud of

- **Provable privacy, not promised privacy**: the wire-payload inspector + Privacy Receipt let anyone verify `0 B` raw egress themselves, live.
- 35 unit/integration tests, 98.6% line / 87.3% branch coverage on the privacy engine — every privacy invariant tested deterministically, no live cloud calls needed.
- Honest degradation everywhere: no Nano, no network, blocked App Check — local triage always works and the UI says exactly what degraded.

## What we learned

- Hybrid inference mode discipline matters: `PREFER_ON_DEVICE` on raw input is a silent-leak footgun; the SDK's `inferenceSource` makes routing auditable.
- Deterministic scrubbing + semantic on-device extraction is stronger than either alone; regex catches structured secrets, Nano catches names/orgs that regex can't.

## What's next

- Differential-privacy noise budgets for numeric telemetry; team-mode multi-user seal reviews; zero-knowledge proofs of scrubbing; Chrome extension that scrubs any paste-anywhere box.

## Built with

`react` · `typescript` · `vite` · `firebase` (`AI Logic hybrid inference`, `App Check`, `Anonymous Auth`, `Firestore`) · `chrome built-in gemini nano` · `vitest` · `firebase-hosting`

## Testing instructions

1. Open the hosted demo (URL above) in Chrome 139+ (or Firefox/Safari — local triage still runs with the deterministic shield).
2. Load the **Northstar SSO** synthetic sample from the Capture Panel (includes a fake API key, JWT, customer org, email, and IP).
3. Watch the Privacy Receipt on the Seal Gate card: `inferenceSource`, `0 B` raw egress.
4. Open **Inspect Wire Payload** — every raw secret is a `[[PLACEHOLDER]]` token.
5. Click **Approve & Diagnose** — cloud correlation runs, placeholders re-hydrate locally in the reply.
6. Optional: DevTools → Network tab → throttle to Offline → capture another incident → see `QUEUED_FOR_CLOUD`, restore network → auto-escalation.
