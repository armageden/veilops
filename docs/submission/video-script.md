# VeilOps — 3-Minute Demo Video Script

Target: ≤ 3:00 (only the first 3 minutes are judged). Record at 1080p, browser at 100% zoom, DevTools Network tab visible for the zero-egress proof moments.

## Shot list & script

| Time | Screen | Voiceover |
|---|---|---|
| 0:00–0:20 | Devpost problem slide OR blank editor with a raw ticket full of credentials | "Support engineers paste raw customer tickets — API keys, JWTs, emails — straight into cloud AI tools every day. That's a data breach waiting to happen. Cloud LLMs can't help it; and tiny on-device models can't correlate across incidents. What if you didn't have to choose?" |
| 0:20–0:50 | VeilOps Capture Panel. Paste the Northstar SSO sample. DevTools Network tab open and idle. | "This is VeilOps — a zero-trust triage desk. I paste a real-looking customer ticket. Everything you're about to see runs **inside the browser**. Watch the Network tab: it stays empty. Zero bytes of raw data leave the machine." |
| 0:50–1:30 | Seal Gate Card: inline token chips, wire payload drawer OPEN, Privacy Receipt with `on_device` + `0 B`. | "The local pipeline compresses the trace, deterministically masks secrets, then extracts a structured incident card with **Gemini Nano running on-device** — Firebase AI Logic `ONLY_ON_DEVICE` mode. The wire payload inspector shows exactly what would leave: only `[[PLACEHOLDER]]` tokens. The Privacy Receipt proves 0 bytes raw egress and `inferenceSource: on_device`." |
| 1:30–2:10 | Click **Approve & Diagnose**. Diagnose Panel renders RCA, matched historical incidents, runbook steps, re-hydrated reply. | "After a human seal review, only the sanitized JSON packet escalates — Firebase AI Logic `ONLY_IN_CLOUD` on Gemini Flash, guarded by App Check. It correlates against historical incidents from Firestore, returns a root cause and remediation runbook — and every placeholder is re-hydrated back to real values **locally in the browser**. Never on the server." |
| 2:10–2:40 | DevTools offline toggle → capture → QUEUED_FOR_CLOUD badge → back online → auto-escalation. Then the PREFER_ON_DEVICE synthetic probe. | "Kill the network — capture still works, the packet queues locally in IndexedDB. Back online, it escalates automatically. And we treat `PREFER_ON_DEVICE` as what it is — a routing demo on synthetic data only, because silent cloud fallback on raw PII is a security bug." |
| 2:40–3:00 | Repo page with tests/coverage screenshot. | "Full source, tests, and setup docs are open-source under Apache-2.0. VeilOps: local privacy you can *verify*, cloud intelligence you can *use*. This is hybrid AI done right." |

## Recording notes
- Use the synthetic "Northstar SSO" sample for the main flow (has JWT + key + org + email + IP).
- Pre-seed Firestore history so the correlation section shows `matched historical incidents ≥ 3`.
- If Nano is unavailable on the recording machine, show the deterministic-shield receipt honestly and lean on the wire-payload proof — do NOT fake `on_device`.
- Capture the Network tab idle during capture; cut to it right when pasting.
- Keep the seal-gate wire drawer open ≥ 5 seconds so judges can read tokens.
