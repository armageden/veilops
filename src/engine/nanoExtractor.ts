import {
  getGenerativeModel,
  InferenceMode,
  Schema,
  type AI,
} from 'firebase/ai';
import type { Severity } from '@/domain/types';

export interface NanoTextExtraction {
  headline: string;
  component: string;
  severity: Severity;
  suspectedCause: string;
  semanticEntities: string[];
  inferenceSource: string;
}

export interface NanoScreenshotExtraction {
  visualHeadline: string;
  suspectedComponent: string;
  visibleSensitiveEntities: string[];
  inferenceSource: string;
}

export interface NanoAvailabilityReport {
  available: boolean;
  status: string;
  detail: string;
}

interface GlobalLanguageModel {
  availability?: (opts?: unknown) => Promise<string>;
}

export async function checkNanoAvailability(): Promise<NanoAvailabilityReport> {
  const g = globalThis as unknown as {
    LanguageModel?: GlobalLanguageModel;
    ai?: { languageModel?: { capabilities?: () => Promise<{ available?: string }> } };
  };

  try {
    if (g.LanguageModel?.availability) {
      const status = await g.LanguageModel.availability();
      const ready = status === 'available' || status === 'readily';
      return {
        available: ready,
        status,
        detail: ready
          ? 'Chrome On-Device Gemini Nano is ready.'
          : `Chrome Prompt API status: "${status}". Enable Prompt API flags or wait for download in chrome://on-device-internals.`,
      };
    }

    if (g.ai?.languageModel?.capabilities) {
      const caps = await g.ai.languageModel.capabilities();
      const status = caps?.available ?? 'unavailable';
      const ready = status === 'readily' || status === 'available';
      return {
        available: ready,
        status,
        detail: ready
          ? 'Chrome On-Device Gemini Nano is ready.'
          : `Chrome AI capabilities status: "${status}".`,
      };
    }
  } catch (err) {
    return {
      available: false,
      status: 'error',
      detail: err instanceof Error ? err.message : 'Unable to probe Prompt API.',
    };
  }

  return {
    available: false,
    status: 'unsupported',
    detail:
      'Browser does not expose Chrome Prompt API (LanguageModel). Using local Deterministic Shield.',
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function normalizeSeverity(val: unknown): Severity {
  if (val === 'SEV1' || val === 'SEV2' || val === 'SEV3') return val;
  return 'SEV2';
}

const textSchema = Schema.object({
  properties: {
    headline: Schema.string(),
    component: Schema.string(),
    severity: Schema.enumString({ enum: ['SEV1', 'SEV2', 'SEV3'] }),
    suspectedCause: Schema.string(),
    semanticEntities: Schema.array({ items: Schema.string() }),
  },
});

const screenshotSchema = Schema.object({
  properties: {
    visualHeadline: Schema.string(),
    suspectedComponent: Schema.string(),
    visibleSensitiveEntities: Schema.array({ items: Schema.string() }),
  },
});

/**
 * Runs single-turn ONLY_ON_DEVICE structured extraction on already-scrubbed text.
 */
export async function extractTextWithNano(
  ai: AI,
  compressedSealedText: string,
  timeoutMs = 20000,
): Promise<NanoTextExtraction> {
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      promptOptions: {
        responseConstraint: textSchema,
      },
    },
  });

  const prompt = [
    'Extract a concise incident summary and list any remaining sensitive names (person names, organization/company names, internal hostnames, or service codenames) that are not already masked as [[...]].',
    'Preserve existing [[...]] placeholders verbatim.',
    'Return strict JSON only.',
    '',
    compressedSealedText,
  ].join('\n');

  const result = await withTimeout(
    model.generateContent(prompt),
    timeoutMs,
    'On-device text extraction',
  );
  const rawJson = result.response.text();
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const source =
    (result.response as unknown as { inferenceSource?: string }).inferenceSource ??
    'on_device';

  return {
    headline: String(parsed.headline ?? 'Incident Summary'),
    component: String(parsed.component ?? 'application'),
    severity: normalizeSeverity(parsed.severity),
    suspectedCause: String(parsed.suspectedCause ?? ''),
    semanticEntities: Array.isArray(parsed.semanticEntities)
      ? parsed.semanticEntities.map(String)
      : [],
    inferenceSource: source,
  };
}

/**
 * Runs a separate single-turn ONLY_ON_DEVICE call on a downscaled JPEG screenshot.
 */
export async function extractScreenshotWithNano(
  ai: AI,
  downscaledJpeg: Blob,
  timeoutMs = 20000,
): Promise<NanoScreenshotExtraction> {
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      promptOptions: {
        responseConstraint: screenshotSchema,
      },
    },
  });

  const base64 = await blobToBase64(downscaledJpeg);
  const prompt =
    'Read this error screenshot. Summarize the technical error briefly, identify the component, and list every visible sensitive string (emails, API keys, tokens, customer/company names, hostnames) in visibleSensitiveEntities.';

  const result = await withTimeout(
    model.generateContent([
      prompt,
      {
        inlineData: {
          data: base64,
          mimeType: downscaledJpeg.type || 'image/jpeg',
        },
      },
    ]),
    timeoutMs,
    'On-device screenshot extraction',
  );

  const parsed = JSON.parse(result.response.text()) as Record<string, unknown>;
  const source =
    (result.response as unknown as { inferenceSource?: string }).inferenceSource ??
    'on_device';

  return {
    visualHeadline: String(parsed.visualHeadline ?? ''),
    suspectedComponent: String(parsed.suspectedComponent ?? 'ui'),
    visibleSensitiveEntities: Array.isArray(parsed.visibleSensitiveEntities)
      ? parsed.visibleSensitiveEntities.map(String)
      : [],
    inferenceSource: source,
  };
}

/**
 * Isolated PREFER_ON_DEVICE routing test strictly for synthetic sample incidents.
 */
export async function runSyntheticHybridProbe(
  ai: AI,
  syntheticSampleText: string,
  cloudModelName: string,
): Promise<{ output: string; inferenceSource: string; latencyMs: number }> {
  const probeSchema = Schema.object({
    properties: {
      headline: Schema.string(),
      component: Schema.string(),
      severity: Schema.enumString({ enum: ['SEV1', 'SEV2', 'SEV3'] }),
    },
  });

  const model = getGenerativeModel(ai, {
    mode: InferenceMode.PREFER_ON_DEVICE,
    inCloudParams: {
      model: cloudModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: probeSchema,
      },
    },
    onDeviceParams: {
      promptOptions: {
        responseConstraint: probeSchema,
      },
    },
  });

  const started = performance.now();
  const result = await model.generateContent(
    `Classify this synthetic sample incident briefly:\n\n${syntheticSampleText.slice(0, 1200)}`,
  );
  const latencyMs = Math.round(performance.now() - started);
  const source =
    (result.response as unknown as { inferenceSource?: string }).inferenceSource ??
    'unknown';

  return {
    output: result.response.text(),
    inferenceSource: source,
    latencyMs,
  };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
