# VeilOps — Zero-Trust Support-to-Engineering Triage Workspace

Built for the Google Firebase `#BuildHybridAI` 2026 hackathon (Web/Chrome).

VeilOps separates **local zero-egress privacy** from **cloud cross-incident reasoning** using Firebase AI Logic hybrid inference, Firebase App Check, Anonymous Auth, Firestore, and an isolated browser IndexedDB vault (`veil_vault`).

## Architecture Highlights

1. **Zero-Egress Local Pipeline (`InferenceMode.ONLY_ON_DEVICE` + Deterministic Shield):**
   - Compresses stack traces (`<= 1,500` tokens, stripping `node_modules` and vendor frames) and downscales attached error screenshots (`<= 768px` JPEG, with `512px` low-VRAM mode).
   - **Pass 1 (Deterministic Pre-Scrub):** Neutralizes `[[...]]` placeholder injection and masks API keys, JWTs, Bearer headers, DB connection URIs, emails, IPv4s, SSNs, phones, and context-keyed high-entropy secrets (ignoring git SHAs and UUIDs).
   - **Pass 2 (On-Device Gemini Nano):** Runs separate single-turn flat-schema `ONLY_ON_DEVICE` extractions for text and screenshot attachments, falling back to a local deterministic entity heuristic on unsupported browsers so raw egress remains `0 B` everywhere.
   - **Pass 3 (Deterministic Post-Scrub):** Applies Nano-discovered semantic entities and re-runs structured secret scanning across every output string so secrets read from screenshots never leak.
   - Raw text, screenshot blobs, and `VaultMap` dictionaries stay inside an isolated IndexedDB database (`veil_vault`).
2. **Cloud Correlation & Local Re-Hydration (`InferenceMode.ONLY_IN_CLOUD`):**
   - After Seal Gate review, only `SanitizedIncidentPacket` escalates to `gemini-3.8-flash` (guarded by Firebase App Check + Anonymous Auth) alongside up to 5 sanitized historical incidents queried from Firestore by `errorSignature` / `component`.
   - Placeholder tokens (`[[ORG_1]]`, `[[KEY_1]]`) returned by Cloud Gemini are re-hydrated strictly inside the browser using React text segments.
   - An isolated **"Test PREFER_ON_DEVICE (Synthetic)"** probe lets judges verify SDK hybrid fallback (`InferenceMode.PREFER_ON_DEVICE` + `inferenceSource`) on synthetic data without putting real PII at risk.

## Setup & Local Run

### 1. Install dependencies & run local checks
```bash
npm install
npm test
npm run lint
npm run build
```

### 2. Enable Chrome On-Device Gemini Nano (Desktop Chrome 139+)
Launch Google Chrome with Prompt API flags enabled and verify the model downloads at `chrome://on-device-internals`:
```bash
google-chrome-stable --enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput chrome://on-device-internals
```

### 3. Configure Firebase Project & App Check
1. Copy `.env.example` to `.env.local` and fill in your Firebase web app config and reCAPTCHA Enterprise site key.
2. Sign in and provision AI Logic & Firestore:
   ```bash
   npx firebase-tools@latest login
   npx firebase-tools@latest use <YOUR_FIREBASE_PROJECT_ID>
   npx firebase-tools@latest init ailogic
   ```
3. In Firebase Console:
   - Enable **Anonymous Authentication**.
   - Enable **App Check** with **reCAPTCHA Enterprise** for production domains, and register the console debug token printed during `npm run dev` under **App Check -> Apps -> Manage debug tokens**.
   - Enforce App Check on **Firebase AI Logic** and **Cloud Firestore**.
   - **Judging/demo shortcut:** set `VITE_APPCHECK_DEBUG_TOKEN` in `.env.local` (any fixed string) to run Cloud Diagnose with App Check debug-token attestation — no reCAPTCHA Enterprise provisioning required.
4. Deploy rules, indexes, and hosting:
   ```bash
   npm run build
   npx firebase-tools@latest deploy
   ```
