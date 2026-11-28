import { describe, expect, it, vi } from 'vitest';
import { asRawText } from '@/domain/types';
import {
  compressTicketAndTrace,
  computeErrorSignature,
  downscaleImageToJpeg,
  estimateTokens,
} from '@/engine/compressor';

describe('compressor', () => {
  it('strips vendor frames and bounds output within the 1500-token budget', () => {
    const vendorFrames = Array.from(
      { length: 25 },
      (_, i) =>
        `    at Layer.handle (/srv/app/node_modules/express/lib/layer${i}.js:${10 + i}:5)`,
    );
    const appFrames = Array.from(
      { length: 22 },
      (_, i) => `    at handlerStep${i} (/srv/app/src/routes/checkout.ts:${20 + i}:7)`,
    );
    const raw = asRawText(
      [
        'Customer checkout failed during peak window.',
        'Error: CheckoutPoolTimeout: unable to acquire slot',
        ...appFrames.slice(0, 10),
        ...vendorFrames,
        ...appFrames.slice(10),
      ].join('\n'),
    );

    const compressed = compressTicketAndTrace(raw, 1500);
    expect(compressed.compressedTrace).not.toContain('node_modules');
    expect(compressed.compressedTrace).toContain('handlerStep0');
    expect(compressed.compressedTrace).toContain('handlerStep21');
    expect(compressed.compressedTrace).toContain('omitted');
    expect(estimateTokens(compressed.compressedText)).toBeLessThanOrEqual(1500);

    const tinyBudget = compressTicketAndTrace(raw, 20);
    expect(tinyBudget.compressedText).toContain('truncated to budget');
  });

  it('produces identical error signatures across volatile IDs, IPs, and line numbers', () => {
    const a = `Error: JwtAudienceMismatchError: token audience mismatch for 10.0.1.5 user 550e8400-e29b-41d4-a716-446655440000
    at verifySessionJwt (/srv/auth/src/middleware/verifyJwt.ts:84:19)`;
    const b = `Error: JwtAudienceMismatchError: token audience mismatch for 192.168.4.22 user 11111111-2222-3333-4444-555555555555
    at verifySessionJwt (/srv/auth/src/middleware/verifyJwt.ts:91:3)`;
    const c = `Error: StripeSignatureVerificationError: invalid signature
    at verifyWebhook (/app/billing/src/webhooks.ts:12:4)`;

    expect(computeErrorSignature(a)).toBe(computeErrorSignature(b));
    expect(computeErrorSignature(a)).not.toBe(computeErrorSignature(c));
    expect(computeErrorSignature('')).toMatch(/^sig_[0-9a-f]{8}$/);
  });

  it('downscales attached screenshot blobs via offscreen canvas to JPEG', async () => {
    const closeMock = vi.fn();
    const g = globalThis as unknown as {
      createImageBitmap?: (b: Blob) => Promise<{ width: number; height: number; close: () => void }>;
    };
    const origCreateImageBitmap = g.createImageBitmap;
    g.createImageBitmap = vi.fn(async () => ({
      width: 1536,
      height: 768,
      close: closeMock,
    }));

    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    const spyCreate = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ fillStyle: '', fillRect, drawImage }),
          toBlob: (cb: (b: Blob | null) => void) =>
            cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' })),
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    });

    try {
      const out = await downscaleImageToJpeg(
        new Blob(['png'], { type: 'image/png' }),
        768,
      );
      expect(out.type).toBe('image/jpeg');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 768, 384);
      expect(closeMock).toHaveBeenCalledTimes(1);
    } finally {
      spyCreate.mockRestore();
      g.createImageBitmap = origCreateImageBitmap;
    }
  });

  it('falls back to HTMLImageElement decoding when createImageBitmap is unavailable', async () => {
    const g = globalThis as { createImageBitmap?: unknown };
    const hadBitmap = 'createImageBitmap' in g;
    const origBitmap = g.createImageBitmap;
    delete g.createImageBitmap;

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();

    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 2048;
      naturalHeight = 1024;
      width = 2048;
      height = 1024;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);

    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    const spyCreate = vi.spyOn(document, 'createElement').mockImplementation(
      (tag: string) => {
        if (tag === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => ({ fillStyle: '', fillRect, drawImage }),
            toBlob: (cb: (b: Blob | null) => void) =>
              cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' })),
          } as unknown as HTMLCanvasElement;
        }
        return origCreateElement(tag);
      },
    );

    try {
      const out = await downscaleImageToJpeg(
        new Blob(['png'], { type: 'image/png' }),
        512,
      );
      expect(out.type).toBe('image/jpeg');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 512, 256);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
    } finally {
      spyCreate.mockRestore();
      vi.unstubAllGlobals();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      if (hadBitmap) g.createImageBitmap = origBitmap;
    }
  });

  it('rejects when the 2D canvas context is unavailable', async () => {
    const closeMock = vi.fn();
    const g = globalThis as unknown as {
      createImageBitmap?: (b: Blob) => Promise<{
        width: number;
        height: number;
        close: () => void;
      }>;
    };
    const origCreateImageBitmap = g.createImageBitmap;
    g.createImageBitmap = vi.fn(async () => ({
      width: 800,
      height: 600,
      close: closeMock,
    }));

    const origCreateElement = document.createElement.bind(document);
    const spyCreate = vi.spyOn(document, 'createElement').mockImplementation(
      (tag: string) => {
        if (tag === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => null,
          } as unknown as HTMLCanvasElement;
        }
        return origCreateElement(tag);
      },
    );

    try {
      await expect(
        downscaleImageToJpeg(new Blob(['png'], { type: 'image/png' })),
      ).rejects.toThrow('2D canvas context unavailable');
    } finally {
      spyCreate.mockRestore();
      g.createImageBitmap = origCreateImageBitmap;
    }
  });
});
