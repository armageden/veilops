import { describe, expect, it, vi } from 'vitest';
import { asRawText } from '@/domain/types';
import { runLocalTriage } from '@/engine/triagePipeline';

describe('triagePipeline', () => {
  it('runs Pass 3 post-scrub on Nano outputs so echoed screenshot secrets never escape', async () => {
    const rawText = asRawText(
      'Customer: Elena Vance at Northstar Logistics Corp hit 401 on auth-edge.northstar.internal',
    );
    const fakeImage = new Blob(['fake-image-bytes'], { type: 'image/png' });

    const record = await runLocalTriage(
      {
        isNanoAvailable: async () => ({
          available: true,
          detail: 'Nano ready',
        }),
        extractTextWithNano: vi.fn(async () => ({
          headline: '401 failure for Northstar Logistics Corp',
          component: 'auth-gateway',
          severity: 'SEV1' as const,
          suspectedCause: 'Token verification mismatch for Elena Vance',
          semanticEntities: ['Northstar Logistics Corp', 'Elena Vance'],
          inferenceSource: 'on_device',
        })),
        downscaleImage: vi.fn(async (b) => b),
        extractScreenshotWithNano: vi.fn(async () => ({
          visualHeadline:
            'Screenshot shows key AIzaSyEchoedScreenshotKey998877 and ops@northstar-demo.example',
          suspectedComponent: 'auth-edge',
          visibleSensitiveEntities: ['Northstar Logistics Corp'],
          inferenceSource: 'on_device',
        })),
      },
      { rawText, rawImageBlob: fakeImage },
    );

    expect(record.telemetry.localEngine).toBe('gemini_nano');
    expect(record.telemetry.textInferenceSource).toBe('on_device');
    expect(record.telemetry.imageInferenceSource).toBe('on_device');
    expect(record.telemetry.scrubbedBytesSent).toBe(0);

    const serializedPacket = JSON.stringify(record.sanitizedPacket);
    expect(serializedPacket).not.toContain('Northstar Logistics Corp');
    expect(serializedPacket).not.toContain('Elena Vance');
    expect(serializedPacket).not.toContain('AIzaSyEchoedScreenshotKey998877');
    expect(serializedPacket).not.toContain('ops@northstar-demo.example');
    expect(record.rawImageBlob).toBe(fakeImage);
  });

  it('falls back cleanly to deterministic local shield when Nano is unavailable or throws', async () => {
    const rawText = asRawText(
      'Customer: Marcus Chen\nOrg: Meridian Health Systems\nStripe webhook whsec_fallbackTest99887766',
    );

    const unavailableRec = await runLocalTriage(
      {
        isNanoAvailable: async () => ({
          available: false,
          detail: 'Prompt API not exposed',
        }),
      },
      { rawText },
    );

    expect(unavailableRec.telemetry.localEngine).toBe('deterministic_shield');
    expect(unavailableRec.sanitizedPacket.component).toBe('billing-webhook');
    expect(unavailableRec.sanitizedPacket.sanitizedSummary).not.toContain(
      'Marcus Chen',
    );

    const errorRec = await runLocalTriage(
      {
        isNanoAvailable: async () => ({ available: true, detail: 'ready' }),
        extractTextWithNano: vi.fn(async () => {
          throw new Error('On-device text extraction timed out');
        }),
      },
      {
        rawText: asRawText('Postgres pool error SEV1 outage on orders_prod'),
      },
    );

    expect(errorRec.telemetry.localEngine).toBe('deterministic_shield');
    expect(errorRec.telemetry.fallbackReason).toContain('timed out');
    expect(errorRec.sanitizedPacket.component).toBe('postgres-pool');
    expect(errorRec.sanitizedPacket.severity).toBe('SEV1');
  });

  it('runs deterministic-only triage with default component and severity when forced', async () => {
    const record = await runLocalTriage(
      { isNanoAvailable: async () => ({ available: true, detail: 'ready' }) },
      {
        rawText: asRawText('Something broke in the app layer'),
        forceDeterministicOnly: true,
      },
    );

    expect(record.telemetry.localEngine).toBe('deterministic_shield');
    expect(record.telemetry.fallbackReason).toBe(
      'Deterministic-only mode requested.',
    );
    expect(record.sanitizedPacket.component).toBe('application');
    expect(record.sanitizedPacket.severity).toBe('SEV2');
  });

  it('classifies components and SEV3 severity via deterministic inference', async () => {
    const run = (text: string) =>
      runLocalTriage(
        {
          isNanoAvailable: async () => ({ available: false, detail: 'no nano' }),
        },
        { rawText: asRawText(text) },
      );

    expect(
      (await run('JWT audience mismatch on the auth gateway')).sanitizedPacket
        .component,
    ).toBe('auth-gateway');
    expect(
      (await run('Connection reset while reading from postgres replica pool'))
        .sanitizedPacket.component,
    ).toBe('postgres-pool');
    expect(
      (await run('Minor retry warn observed')).sanitizedPacket.severity,
    ).toBe('SEV3');
  });

  it('keeps quarantined screenshots local when on-device screenshot extraction throws', async () => {
    const fakeImage = new Blob(['img-bytes'], { type: 'image/png' });
    const record = await runLocalTriage(
      {
        isNanoAvailable: async () => ({ available: true, detail: 'ready' }),
        extractTextWithNano: vi.fn(async () => ({
          headline: 'H',
          component: '',
          severity: 'SEV1' as const,
          suspectedCause: '',
          semanticEntities: [],
          inferenceSource: 'on_device',
        })),
        downscaleImage: vi.fn(async (b: Blob) => b),
        extractScreenshotWithNano: vi.fn(async () => {
          throw new Error('GPU OOM during vision turn');
        }),
      },
      {
        rawText: asRawText('Something broke in the app layer'),
        rawImageBlob: fakeImage,
      },
    );

    expect(record.telemetry.textInferenceSource).toBe('on_device');
    expect(record.telemetry.imageInferenceSource).toBeUndefined();
    expect(record.telemetry.fallbackReason).toContain(
      'GPU OOM during vision turn',
    );
    expect(record.telemetry.localEngine).toBe('gemini_nano');
    expect(record.sanitizedPacket.component).toBe('application');
    expect(record.sanitizedPacket.visualSummary).toBeUndefined();
    expect(record.rawImageBlob).toBe(fakeImage);
  });

  it('lets the screenshot turn override a defaulted component and adds a visual summary', async () => {
    const record = await runLocalTriage(
      {
        isNanoAvailable: async () => ({ available: true, detail: 'ready' }),
        extractTextWithNano: vi.fn(async () => ({
          headline: 'UI freeze reported',
          component: '',
          severity: 'SEV2' as const,
          suspectedCause: '',
          semanticEntities: [],
          inferenceSource: 'on_device',
        })),
        downscaleImage: vi.fn(async (b: Blob) => b),
        extractScreenshotWithNano: vi.fn(async () => ({
          visualHeadline: 'Error dialog shows retry banner',
          suspectedComponent: 'auth-edge',
          visibleSensitiveEntities: ['Northstar Logistics Corp'],
          inferenceSource: 'on_device',
        })),
      },
      {
        rawText: asRawText('Something broke in the app layer'),
        rawImageBlob: new Blob(['img'], { type: 'image/png' }),
      },
    );

    expect(record.sanitizedPacket.component).toBe('auth-edge');
    expect(record.sanitizedPacket.visualSummary).toBe(
      'Error dialog shows retry banner',
    );
    expect(record.telemetry.imageInferenceSource).toBe('on_device');
  });
});
