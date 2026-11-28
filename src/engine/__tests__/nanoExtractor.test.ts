import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AI } from 'firebase/ai';
import {
  checkNanoAvailability,
  extractScreenshotWithNano,
  extractTextWithNano,
  runSyntheticHybridProbe,
} from '@/engine/nanoExtractor';

const { state } = vi.hoisted(() => ({
  state: {
    generateContent: vi.fn(),
    lastConfig: null as { mode?: string; inCloudParams?: { model?: string } } | null,
  },
}));

vi.mock('firebase/ai', () => {
  const InferenceMode = {
    ONLY_ON_DEVICE: 'only_on_device',
    ONLY_IN_CLOUD: 'only_in_cloud',
    PREFER_ON_DEVICE: 'prefer_on_device',
  };
  const Schema = {
    object: (def: unknown) => ({ type: 'object', def }),
    string: () => ({ type: 'string' }),
    array: (def: unknown) => ({ type: 'array', def }),
    enumString: (def: unknown) => ({ type: 'enumString', def }),
  };
  return {
    InferenceMode,
    Schema,
    getGenerativeModel: (_ai: unknown, config: unknown) => {
      state.lastConfig = config as {
        mode?: string;
        inCloudParams?: { model?: string };
      } | null;
      return { generateContent: state.generateContent };
    },
  };
});

const fakeAi = {} as AI;

function mockResponse(args: { json: string; inferenceSource?: string }): void {
  state.generateContent.mockResolvedValueOnce({
    response: {
      text: () => args.json,
      inferenceSource: args.inferenceSource,
    },
  });
}

afterEach(() => {
  state.generateContent.mockReset();
  state.lastConfig = null;
  delete (globalThis as Record<string, unknown>).LanguageModel;
  delete (globalThis as Record<string, unknown>).ai;
});

describe('checkNanoAvailability', () => {
  it('reports ready when the modern Prompt API exposes availability()', async () => {
    (globalThis as Record<string, unknown>).LanguageModel = {
      availability: async () => 'available',
    };

    const report = await checkNanoAvailability();
    expect(report.available).toBe(true);
    expect(report.status).toBe('available');
    expect(report.detail).toContain('ready');
  });

  it('reports not-ready when Prompt API is downloadable but not ready', async () => {
    (globalThis as Record<string, unknown>).LanguageModel = {
      availability: async () => 'downloadable',
    };

    const report = await checkNanoAvailability();
    expect(report.available).toBe(false);
    expect(report.status).toBe('downloadable');
    expect(report.detail).toContain('chrome://on-device-internals');
  });

  it('falls back to the legacy ai.languageModel.capabilities() probe', async () => {
    (globalThis as Record<string, unknown>).ai = {
      languageModel: {
        capabilities: async () => ({ available: 'readily' }),
      },
    };

    const report = await checkNanoAvailability();
    expect(report.available).toBe(true);
    expect(report.status).toBe('readily');
  });

  it('treats a capabilities result without an available field as unavailable', async () => {
    (globalThis as Record<string, unknown>).ai = {
      languageModel: {
        capabilities: async () => ({}),
      },
    };

    const report = await checkNanoAvailability();
    expect(report.available).toBe(false);
    expect(report.status).toBe('unavailable');
  });

  it('surfaces LanguageModel.availability() probe errors as unavailable', async () => {
    (globalThis as Record<string, unknown>).LanguageModel = {
      availability: async () => {
        throw new Error('Prompt API exploded');
      },
    };

    const report = await checkNanoAvailability();
    expect(report.available).toBe(false);
    expect(report.status).toBe('error');
    expect(report.detail).toContain('Prompt API exploded');
  });

  it('surfaces probe errors with available=false', async () => {
    (globalThis as Record<string, unknown>).ai = {
      languageModel: {
        capabilities: async () => {
          throw new Error('probe blew up');
        },
      },
    };

    const report = await checkNanoAvailability();
    expect(report.available).toBe(false);
    expect(report.status).toBe('error');
    expect(report.detail).toContain('probe blew up');
  });

  it('reports unsupported when no Prompt API is exposed at all', async () => {
    const report = await checkNanoAvailability();
    expect(report.available).toBe(false);
    expect(report.status).toBe('unsupported');
    expect(report.detail).toContain('Deterministic Shield');
  });
});

describe('extractTextWithNano', () => {
  it('uses ONLY_ON_DEVICE mode and returns parsed structured extraction', async () => {
    mockResponse({
      json: JSON.stringify({
        headline: '401 spike on auth gateway',
        component: 'auth-gateway',
        severity: 'SEV1',
        suspectedCause: 'Token verification mismatch',
        semanticEntities: ['Northstar Logistics Corp'],
      }),
      inferenceSource: 'on_device',
    });

    const out = await extractTextWithNano(fakeAi, 'compressed sealed text');
    expect(out.headline).toBe('401 spike on auth gateway');
    expect(out.component).toBe('auth-gateway');
    expect(out.severity).toBe('SEV1');
    expect(out.semanticEntities).toEqual(['Northstar Logistics Corp']);
    expect(out.inferenceSource).toBe('on_device');
    expect(state.lastConfig?.mode).toBe('only_on_device');
    expect(
      state.generateContent.mock.calls[0]?.[0] as string,
    ).toContain('Preserve existing [[...]] placeholders verbatim.');
  });

  it('applies defaults for missing fields, invalid severity, and absent inferenceSource', async () => {
    mockResponse({ json: JSON.stringify({}) });

    const out = await extractTextWithNano(fakeAi, 'x');
    expect(out.headline).toBe('Incident Summary');
    expect(out.component).toBe('application');
    expect(out.severity).toBe('SEV2');
    expect(out.semanticEntities).toEqual([]);
    expect(out.inferenceSource).toBe('on_device');
  });

  it('rejects when the on-device turn exceeds the explicit timeout', async () => {
    state.generateContent.mockImplementation(() => new Promise<never>(() => {}));

    await expect(
      extractTextWithNano(fakeAi, 'x', 25),
    ).rejects.toThrow('timed out after 0s');
  });
});

describe('extractScreenshotWithNano', () => {
  it('sends the downscaled JPEG inline and parses the screenshot schema', async () => {
    mockResponse({
      json: JSON.stringify({
        visualHeadline: 'Login screen shows 401 banner',
        suspectedComponent: 'auth-edge',
        visibleSensitiveEntities: ['Northstar', 'ops@northstar-demo.example'],
      }),
      inferenceSource: 'on_device',
    });

    const jpeg = new NodeBlob([new Uint8Array([1, 2, 3])], {
      type: 'image/jpeg',
    }) as unknown as Blob;
    const out = await extractScreenshotWithNano(fakeAi, jpeg, 25);

    expect(out.visualHeadline).toBe('Login screen shows 401 banner');
    expect(out.suspectedComponent).toBe('auth-edge');
    expect(out.visibleSensitiveEntities).toHaveLength(2);
    expect(out.inferenceSource).toBe('on_device');
    expect(state.lastConfig?.mode).toBe('only_on_device');

    const callArgs = state.generateContent.mock.calls[0]?.[0] as Array<
      string | { inlineData: { data: string; mimeType: string } }
    >;
    const inlineData = callArgs[1] as {
      inlineData: { data: string; mimeType: string };
    };
    expect(inlineData.inlineData.mimeType).toBe('image/jpeg');
    expect(inlineData.inlineData.data).toBe('AQID'); // base64 of bytes [1, 2, 3]
    expect(callArgs[0]).toContain('visibleSensitiveEntities');
  });

  it('applies defaults for missing screenshot fields and absent inferenceSource', async () => {
    mockResponse({ json: JSON.stringify({}) });

    const jpeg = new NodeBlob([new Uint8Array([9, 8, 7])], {
      type: 'image/jpeg',
    }) as unknown as Blob;
    const out = await extractScreenshotWithNano(fakeAi, jpeg);

    expect(out.visualHeadline).toBe('');
    expect(out.suspectedComponent).toBe('ui');
    expect(out.visibleSensitiveEntities).toEqual([]);
    expect(out.inferenceSource).toBe('on_device');
  });
});

describe('runSyntheticHybridProbe', () => {
  it('routes PREFER_ON_DEVICE with an in-cloud model and reports source + latency', async () => {
    mockResponse({
      json: '{"headline":"synthetic","component":"demo","severity":"SEV3"}',
      inferenceSource: 'on_device',
    });

    const res = await runSyntheticHybridProbe(
      fakeAi,
      'Synthetic sample ticket for routing verification.',
      'gemini-3.8-flash',
    );

    expect(res.output).toBe(
      '{"headline":"synthetic","component":"demo","severity":"SEV3"}',
    );
    expect(res.inferenceSource).toBe('on_device');
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    expect(state.lastConfig?.mode).toBe('prefer_on_device');
    expect(state.lastConfig?.inCloudParams?.model).toBe('gemini-3.8-flash');
  });

  it('bounds the probe prompt to the synthetic sample window', async () => {
    mockResponse({ json: '{}' });

    const longSample = 'x'.repeat(3000);
    await runSyntheticHybridProbe(fakeAi, longSample, 'gemini-3.8-flash');

    const prompt = state.generateContent.mock.calls[0]?.[0] as string;
    expect(prompt.endsWith(longSample.slice(0, 1200))).toBe(true);
    expect(prompt.length).toBeLessThanOrEqual(1300);
  });
});
