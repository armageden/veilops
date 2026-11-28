# VeilOps — Zero-Trust Support-to-Engineering Triage Workspace

* **Author:** farhan
* **Date:** 2026-11-28

## Overview

VeilOps is a browser-based incident and support triage workspace targeting the Google Firebase `#BuildHybridAI` 2026 hackathon (Web/Chrome category, submission deadline Nov 30, 2026 at 22:00 UTC).

Engineers and support responders drop raw customer tickets, stack traces, and error screenshots into the browser. A local-first pipeline keeps sensitive data and raw images inside the browser (`0 bytes` sent out, working offline in IndexedDB), turns messy inputs into a structured, scrubbed incident packet, and sends only the scrubbed packet to Cloud Gemini (protected by Firebase App Check) for cross-incident root-cause analysis and remediation runbooks. Returned placeholders are swapped back to real entity names only inside the browser.

## Analysis

### Core Contradictions Found by Goldfish Review
1. **Fallback vs. Privacy Contradiction (`PREFER_ON_DEVICE` Cliff):** Using `InferenceMode.PREFER_ON_DEVICE` directly on raw customer tickets and screenshots would silently ship unscrubbed secrets to Cloud Gemini whenever a judge or user opens the app in Firefox, Safari, or Chrome without Gemini Nano downloaded.
   - **Inventive Resolution:** Separate privacy enforcement from SDK fallback testing. Real user data uses strict `InferenceMode.ONLY_ON_DEVICE` paired with a pre- and post-model deterministic JS scrubber ("Scrub -> Nano -> Scrub" sandwich). When on-device Gemini Nano is unavailable, the browser falls back to a local deterministic regex/entropy + heuristic entity scrubber so raw egress remains `0 bytes` everywhere, while an explicit "Hybrid Routing Test" mode on synthetic sample data lets judges test `PREFER_ON_DEVICE` and `inferenceSource` switching safely.
2. **Screenshot Leakage Blindspot:** On-device Gemini Nano outputs text/JSON, not edited image pixels, and can echo sensitive text read from a screenshot (such as a `Bearer` token or customer email) into its JSON `summary` field.
   - **Inventive Resolution:** Quarantine raw images strictly in IndexedDB (never upload images to Cloud or Storage) and run the deterministic regex/entropy scrubber *both before and after* Gemini Nano runs across every string field in Nano's JSON output.
3. **4,000-Token Window & AMD Vega Hardware Risk:** Sending a long stack trace, high-res screenshot, and deep JSON schema in one prompt exceeds Gemini Nano's ~4,000-token limit or stalls on CPU fallback if Chrome rejects the host's AMD Vega integrated GPU.
   - **Inventive Resolution:** Compress stack traces in JS first (strip `node_modules`/vendor frames, cap input around 1,500 tokens), split text extraction and downscaled screenshot extraction (`<=768px` JPEG) into separate single-turn flat-schema calls, and make Hour 0–2 Chrome hardware verification a hard go/no-go gate before building UI around multimodal Nano.
4. **"Dev Console" Design Risk:** Highlighting `inferenceSource` JSON diffs as the main screen makes the app look like an SDK test harness rather than a finished product.
   - **Inventive Resolution:** Make the main interface a clean 3-step triage desk (Capture -> Seal Gate -> Diagnose & Act) and tuck `inferenceSource`, egress byte count (`0 B` raw vs. scrubbed KB), and App Check status into a compact "Privacy Receipt" badge on each incident card.
5. **Cloud Fallback Mode Choice:** Using `PREFER_IN_CLOUD` for multi-incident root-cause analysis would silently degrade to a 4,000-token single-turn local model when offline.
   - **Inventive Resolution:** Use `InferenceMode.ONLY_IN_CLOUD` (`gemini-3.8-flash`) for cross-incident Cloud RCA; when offline, queue sealed packets in IndexedDB and offer optional single-record local quick triage via `ONLY_ON_DEVICE`.

### Ideal Final Result
Every judge—on Chrome 158 with Gemini Nano, offline without Wi-Fi, or on an unsupported browser—experiences a complete triage product where zero raw secrets or screenshots ever leave the browser, while Cloud Gemini still delivers cross-incident correlation and locally re-hydrated remediation runbooks under enforced Firebase App Check.

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Browser-only React + TypeScript app using Firebase AI Logic Web SDK (`>=12.5.0`), Firebase Hosting, Firebase App Check (reCAPTCHA Enterprise + dev debug token gated to dev mode), Anonymous Auth, and Firestore.
  * "Scrub -> Nano (`ONLY_ON_DEVICE`) -> Scrub" pipeline with collision-resistant placeholder tokens (`[[KEY_1]]`), image quarantine in IndexedDB, and XSS-safe React segment re-hydration.
  * Cloud escalation (`ONLY_IN_CLOUD` with `gemini-3.8-flash`) using top-5 error-signature-matched sanitized incidents from Firestore to generate root-cause analysis, runbooks, and customer replies.
  * Offline capture and queueing in IndexedDB with automatic cloud sync when back online.
  * 3 curated synthetic demo incidents (including a screenshot containing fake secrets) plus pre-seeded sanitized Firestore history so judges see cross-incident patterns immediately.
  * Explicit App Check blocked-state handling (ad-blockers/Incognito) so local triage stays functional even if reCAPTCHA is blocked.
* **Out-of-Scope Non-Goals:**
  * Android or iOS builds (connected phone `Daria DM-B50104` on LineageOS 15 lacks Google AICore).
  * Custom pixel-level image blurring/redaction inside screenshots (images never leave IndexedDB).
  * Multi-tenant team invites, full OAuth/RBAC, or vector embedding search (replaced by deterministic `errorSignature` / `component` Firestore queries).
  * Using `PREFER_ON_DEVICE` on real user PII.

## Alternatives Weighed

* **Android Native App (Kotlin + AICore):** Rejected after inspecting connected hardware (`Daria DM-B50104`, MediaTek `mt6877`, LineageOS 15); `com.google.android.aicore` is not installed and cannot run on-device Gemini Nano locally, preventing a verifiable on-device demo.
* **Offline Notes / Document Summarizer:** Rejected because it directly duplicates Firebase's official hybrid tutorial and fails the Quality of the Idea criterion.
* **CaseShield (Clinical / Legal / HR Intake Triage):** Rejected for the 55-hour timeline because synthesizing realistic multi-record clinical/legal datasets and domain-specific deterministic scrubbers carries higher risk than developer/support incident triage.
* **`PREFER_ON_DEVICE` on Raw Input:** Rejected because silent cloud fallback on unsupported browsers violates the core zero-egress security promise.

## Key Decisions & Staging for Next Steps

1. **Hour 0–2 Hardware Gate (Must Run First):** Enable `#prompt-api-for-gemini-nano`, `#prompt-api-for-gemini-nano-multimodal-input`, and `#optimization-guide-on-device-model` (`Enabled BypassPerfRequirement`) in `google-chrome-stable` (`158.0.8127.88`), confirm `OptGuideOnDeviceModel` downloads in `chrome://on-device-internals`, and benchmark latency on a 1,500-token text + `768px` image prompt before building full UI.
2. **Fallback Decision Rule:** If AMD Vega drops to slow CPU inference (>15s) or hangs on multimodal, shrink text prompts (<1,200 tokens), downscale images (`512px`) behind an explicit "Scan Screenshot" button, and keep deterministic local scrubbing fast.
3. **Firebase Setup Requirement:** Authenticate `firebase-tools`, create/select a Firebase project, enable Firebase AI Logic (Gemini Developer API), enforce App Check on AI Logic and Firestore, and verify in a clean Incognito window before recording the <=3-minute demo video.
