import {
  asSealedText,
  type EntityCategory,
  type PrivacyTelemetry,
  type RawText,
  type SanitizedIncidentPacket,
  type Severity,
  type VaultRecord,
} from '@/domain/types';
import {
  compressTicketAndTrace,
  downscaleImageToJpeg,
} from '@/engine/compressor';
import type {
  NanoScreenshotExtraction,
  NanoTextExtraction,
} from '@/engine/nanoExtractor';
import {
  extractHeuristicEntities,
  maskEntityList,
  scrubStructuredSecrets,
  type SemanticEntityCandidate,
} from '@/engine/scrubber';

export interface TriagePipelineDeps {
  isNanoAvailable: () => Promise<{ available: boolean; detail: string }>;
  extractTextWithNano?: (compressedSealedText: string) => Promise<NanoTextExtraction>;
  extractScreenshotWithNano?: (jpegBlob: Blob) => Promise<NanoScreenshotExtraction>;
  downscaleImage?: (blob: Blob, maxEdge?: number) => Promise<Blob>;
  createIncidentId?: () => string;
  now?: () => number;
}

export interface LocalTriageInput {
  rawText: RawText;
  rawImageBlob?: Blob;
  forceDeterministicOnly?: boolean;
  imageMaxEdge?: number;
}

/**
 * Executes the strict zero-egress local pipeline:
 * Compress -> Pass 1 Scrub -> Pass 2 Nano (or Heuristic Fallback) -> Pass 3 Post-Scrub.
 */
export async function runLocalTriage(
  deps: TriagePipelineDeps,
  input: LocalTriageInput,
): Promise<VaultRecord> {
  const started = performance.now();
  const now = deps.now?.() ?? Date.now();
  const incidentId =
    deps.createIncidentId?.() ??
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `inc_${now}`);

  const compressed = compressTicketAndTrace(input.rawText, 1500);
  const pass1Full = scrubStructuredSecrets(compressed.compressedText);
  const pass1Trace = scrubStructuredSecrets(
    compressed.compressedTrace,
    pass1Full.vaultMap,
  );

  let vaultMap = pass1Trace.vaultMap;
  const categories = new Set<EntityCategory>([
    ...pass1Full.redactedCategories,
    ...pass1Trace.redactedCategories,
  ]);

  let localEngine: PrivacyTelemetry['localEngine'] = 'deterministic_shield';
  let textInferenceSource: string | undefined;
  let imageInferenceSource: string | undefined;
  let fallbackReason: string | undefined;

  let rawHeadline = deriveFallbackHeadline(pass1Full.sealedText);
  let rawComponent = inferComponentFromText(pass1Full.sealedText);
  let severity: Severity = inferSeverityFromText(pass1Full.sealedText);
  let rawSummary: string = pass1Full.sealedText;
  let rawVisualSummary = '';
  const discoveredEntities: SemanticEntityCandidate[] = [];

  const availability = input.forceDeterministicOnly
    ? { available: false, detail: 'Deterministic-only mode requested.' }
    : await deps.isNanoAvailable();

  if (availability.available && deps.extractTextWithNano) {
    try {
      const nanoText = await deps.extractTextWithNano(pass1Full.sealedText);
      localEngine = 'gemini_nano';
      textInferenceSource = nanoText.inferenceSource;
      rawHeadline = nanoText.headline || rawHeadline;
      rawComponent = nanoText.component || rawComponent;
      severity = nanoText.severity;
      rawSummary = nanoText.suspectedCause
        ? `${nanoText.suspectedCause}\n\n${pass1Full.sealedText}`
        : pass1Full.sealedText;

      for (const ent of nanoText.semanticEntities) {
        discoveredEntities.push({ value: ent });
      }
    } catch (err) {
      fallbackReason =
        err instanceof Error ? err.message : 'On-device text extraction failed.';
    }
  } else {
    fallbackReason = availability.detail;
  }

  if (input.rawImageBlob) {
    if (availability.available && deps.extractScreenshotWithNano) {
      try {
        const downscale = deps.downscaleImage ?? downscaleImageToJpeg;
        const jpeg = await downscale(
          input.rawImageBlob,
          input.imageMaxEdge ?? 768,
        );
        const nanoImg = await deps.extractScreenshotWithNano(jpeg);
        localEngine = 'gemini_nano';
        imageInferenceSource = nanoImg.inferenceSource;
        rawVisualSummary = nanoImg.visualHeadline;
        if (rawComponent === 'application' && nanoImg.suspectedComponent) {
          rawComponent = nanoImg.suspectedComponent;
        }
        for (const ent of nanoImg.visibleSensitiveEntities) {
          discoveredEntities.push({ value: ent });
        }
      } catch (err) {
        const reason =
          err instanceof Error
            ? err.message
            : 'On-device screenshot extraction failed.';
        fallbackReason = fallbackReason ? `${fallbackReason} ${reason}` : reason;
      }
    } else if (!fallbackReason) {
      fallbackReason =
        'Screenshot held in local IndexedDB vault; AI screenshot extraction requires Chrome On-Device AI.';
    }
  }

  // Always augment with deterministic local heuristics if Nano did not run or missed patterned org/person labels
  for (const h of extractHeuristicEntities(pass1Full.sealedText)) {
    discoveredEntities.push(h);
  }

  // Pass 3: Apply semantic entities + re-scrub every string field in SanitizedIncidentPacket
  const scrubbedHeadline = maskEntityList(rawHeadline, discoveredEntities, vaultMap);
  vaultMap = scrubbedHeadline.vaultMap;
  scrubbedHeadline.redactedCategories.forEach((c) => categories.add(c));

  const scrubbedSummary = maskEntityList(rawSummary, discoveredEntities, vaultMap);
  vaultMap = scrubbedSummary.vaultMap;
  scrubbedSummary.redactedCategories.forEach((c) => categories.add(c));

  const scrubbedTrace = maskEntityList(
    pass1Trace.sealedText,
    discoveredEntities,
    vaultMap,
  );
  vaultMap = scrubbedTrace.vaultMap;
  scrubbedTrace.redactedCategories.forEach((c) => categories.add(c));

  const scrubbedComponent = maskEntityList(
    rawComponent,
    discoveredEntities,
    vaultMap,
  );
  vaultMap = scrubbedComponent.vaultMap;
  scrubbedComponent.redactedCategories.forEach((c) => categories.add(c));

  let sealedVisualSummary = undefined;
  if (rawVisualSummary) {
    const scrubbedVisual = maskEntityList(
      rawVisualSummary,
      discoveredEntities,
      vaultMap,
    );
    vaultMap = scrubbedVisual.vaultMap;
    scrubbedVisual.redactedCategories.forEach((c) => categories.add(c));
    sealedVisualSummary = scrubbedVisual.sealedText;
  }

  const encoder = new TextEncoder();
  const rawBytesBlocked =
    encoder.encode(input.rawText).length + (input.rawImageBlob?.size ?? 0);

  const sanitizedPacket: SanitizedIncidentPacket = {
    incidentId,
    errorSignature: compressed.errorSignature,
    component: scrubbedComponent.sealedText.slice(0, 64),
    severity,
    headline: asSealedText(scrubbedHeadline.sealedText.slice(0, 240)),
    sanitizedSummary: scrubbedSummary.sealedText,
    compressedTrace: scrubbedTrace.sealedText,
    ...(sealedVisualSummary ? { visualSummary: sealedVisualSummary } : {}),
    redactedEntityTypes: Array.from(categories),
    createdAt: now,
  };

  const telemetry: PrivacyTelemetry = {
    localEngine,
    ...(textInferenceSource ? { textInferenceSource } : {}),
    ...(imageInferenceSource ? { imageInferenceSource } : {}),
    rawBytesBlocked,
    scrubbedBytesSent: 0,
    appCheckStatus: 'untested',
    nanoLatencyMs: Math.round(performance.now() - started),
    ...(fallbackReason ? { fallbackReason } : {}),
  };

  return {
    incidentId,
    createdAt: now,
    status: 'SEALED_READY',
    rawText: input.rawText,
    ...(input.rawImageBlob ? { rawImageBlob: input.rawImageBlob } : {}),
    vaultMap,
    sanitizedPacket,
    telemetry,
  };
}

function deriveFallbackHeadline(sealedText: string): string {
  const firstLine = sealedText
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return 'Captured incident packet';
  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}

function inferComponentFromText(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('stripe') || lower.includes('webhook')) return 'billing-webhook';
  if (lower.includes('jwt') || lower.includes('oauth') || lower.includes('auth')) {
    return 'auth-gateway';
  }
  if (lower.includes('postgres') || lower.includes('pool') || lower.includes('econn')) {
    return 'postgres-pool';
  }
  return 'application';
}

function inferSeverityFromText(text: string): Severity {
  if (/\b(?:SEV1|FATAL|outage|down|500|503|exhausted|breach|leak)\b/i.test(text)) {
    return 'SEV1';
  }
  if (/\b(?:SEV3|warn|retry|minor)\b/i.test(text)) {
    return 'SEV3';
  }
  return 'SEV2';
}
