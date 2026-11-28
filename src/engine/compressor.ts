import type { RawText } from '@/domain/types';

const VENDOR_FRAME_RE =
  /(?:node_modules|node:internal|webpack-internal|vite\/deps|react-dom|<anonymous>|chrome-extension:\/\/)/i;
const STACK_FRAME_RE = /^\s*(?:at\s+|File\s+"|[\w.$<>]+\([^)]*:\d+(?::\d+)?\))/;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface CompressedTicket {
  compressedText: string;
  compressedTrace: string;
  errorSignature: string;
  omittedFrames: number;
}

/**
 * Compresses stack traces by stripping vendor/runtime frames and capping total
 * text inside Gemini Nano's safe single-turn prompt budget.
 */
export function compressTicketAndTrace(
  raw: RawText,
  maxTokens = 1500,
): CompressedTicket {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const proseLines: string[] = [];
  const appFrames: string[] = [];
  let omittedFrames = 0;

  for (const line of lines) {
    if (STACK_FRAME_RE.test(line)) {
      if (VENDOR_FRAME_RE.test(line)) {
        omittedFrames += 1;
      } else {
        appFrames.push(line.trimEnd());
      }
    } else {
      proseLines.push(line.trimEnd());
    }
  }

  let keptFrames = appFrames;
  if (appFrames.length > 17) {
    const head = appFrames.slice(0, 12);
    const tail = appFrames.slice(-5);
    const middleOmitted = appFrames.length - 17;
    omittedFrames += middleOmitted;
    keptFrames = [
      ...head,
      `    ... [${middleOmitted} middle app frames omitted] ...`,
      ...tail,
    ];
  }

  const traceParts = [...keptFrames];
  if (omittedFrames > 0 && appFrames.length <= 17) {
    traceParts.push(`    ... [${omittedFrames} vendor frames stripped] ...`);
  }

  const proseBlock = proseLines.join('\n').trim();
  const traceBlock = traceParts.join('\n').trim();
  const combined = [proseBlock, traceBlock].filter(Boolean).join('\n\n');

  const maxChars = maxTokens * 4;
  const boundedCombined =
    combined.length > maxChars
      ? `${combined.slice(0, maxChars - 24)}\n...[truncated to budget]`
      : combined;

  const boundedTrace =
    traceBlock.length > maxChars
      ? `${traceBlock.slice(0, maxChars - 24)}\n...[truncated]`
      : traceBlock;

  return {
    compressedText: boundedCombined,
    compressedTrace: boundedTrace,
    errorSignature: computeErrorSignature(raw),
    omittedFrames,
  };
}

/**
 * Produces a stable signature hash from error class/message and top app frame,
 * stripping volatile IDs, hex pointers, IPs, and timestamps so related outages match.
 */
export function computeErrorSignature(text: string): string {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const errorLine =
    lines.find((l) =>
      /(?:Error|Exception|Timeout|ERR_[A-Z0-9_]+|FATAL|5\d{2}|4\d{2})\b/.test(l),
    ) ??
    lines[0] ??
    'unknown_incident';

  const topAppFrame =
    lines.find((l) => STACK_FRAME_RE.test(l) && !VENDOR_FRAME_RE.test(l)) ?? '';

  const normalize = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
      .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<ip>')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>')
      .replace(/:\d+:\d+/g, ':<loc>')
      .replace(/\d+/g, '<n>')
      .replace(/\s+/g, ' ')
      .trim();

  const fingerprint = `${normalize(errorLine)}|${normalize(topAppFrame)}`;
  return `sig_${fnv1aHex(fingerprint)}`;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Resizes an attached screenshot on an offscreen canvas to a bounded JPEG so
 * on-device multimodal extraction stays inside Gemini Nano's limits.
 */
export async function downscaleImageToJpeg(
  blob: Blob,
  maxEdge = 768,
  quality = 0.75,
): Promise<Blob> {
  const { width, height, draw } = await loadDrawableImage(blob);
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable for screenshot downscaling.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  draw(ctx, targetWidth, targetHeight);

  const jpegBlob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((out) => resolve(out), 'image/jpeg', quality);
  });

  if (!jpegBlob) {
    throw new Error('Failed to encode downscaled screenshot as JPEG.');
  }
  return jpegBlob;
}

async function loadDrawableImage(blob: Blob): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => {
        ctx.drawImage(bitmap, 0, 0, w, h);
        bitmap.close();
      },
    };
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image attachment.'));
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
