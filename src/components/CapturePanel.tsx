import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { FileImage, FlaskConical, Lock, Sparkles, Upload, X } from 'lucide-react';
import { asRawText, type RawText, type SyntheticSample } from '@/domain/types';
import {
  generateSyntheticScreenshotBlob,
  SYNTHETIC_SAMPLES,
} from '@/data/syntheticSamples';

interface CapturePanelProps {
  nanoReady: boolean;
  nanoStatusDetail: string;
  busy: boolean;
  onCapture: (input: {
    rawText: RawText;
    rawImageBlob?: Blob;
    imageMaxEdge: number;
  }) => Promise<void>;
  onRunHybridProbe: (sample: SyntheticSample) => Promise<void>;
  probeResult: { output: string; inferenceSource: string; latencyMs: number } | null;
  probeError: string | null;
  probeBusy: boolean;
}

export function CapturePanel({
  nanoReady,
  nanoStatusDetail,
  busy,
  onCapture,
  onRunHybridProbe,
  probeResult,
  probeError,
  probeBusy,
}: CapturePanelProps) {
  const [rawText, setRawText] = useState('');
  const [imageBlob, setImageBlob] = useState<Blob | undefined>(undefined);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [lowVramMode, setLowVramMode] = useState(false);

  useEffect(() => {
    if (!imageBlob) {
      setImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageBlob);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageBlob]);

  async function handleLoadSample(sample: SyntheticSample) {
    setRawText(sample.rawText);
    if (sample.screenshotScenario) {
      const blob = await generateSyntheticScreenshotBlob(sample.screenshotScenario);
      setImageBlob(blob);
    } else {
      setImageBlob(undefined);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) setImageBlob(file);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!rawText.trim() || busy) return;
    await onCapture({
      rawText: asRawText(rawText),
      rawImageBlob: imageBlob,
      imageMaxEdge: lowVramMode ? 512 : 768,
    });
  }

  return (
    <section className="panel capture-panel">
      <div className="panel-header">
        <div>
          <span className="step-tag">Step 1 · Local Capture</span>
          <h2>Intake &amp; Local Vault</h2>
        </div>
        <span className={`status-badge ${nanoReady ? 'badge-green' : 'badge-amber'}`}>
          {nanoReady ? 'Chrome Gemini Nano Ready' : 'Deterministic Shield Active'}
        </span>
      </div>

      <p className="muted-caption">{nanoStatusDetail}</p>

      <div className="sample-strip">
        <span className="sample-label">Synthetic presets (safe fake PII):</span>
        <div className="sample-buttons">
          {SYNTHETIC_SAMPLES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => void handleLoadSample(sample)}
            >
              <Sparkles size={13} />
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="capture-form">
        <label htmlFor="raw-ticket-input" className="field-label">
          Raw customer ticket, stack trace, or logs (never leaves browser un-scrubbed)
        </label>
        <textarea
          id="raw-ticket-input"
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={11}
          placeholder="Paste raw support ticket, API errors, JWTs, or stack traces..."
          required
        />

        <div className="attachment-bar">
          <label className="upload-btn">
            <Upload size={14} />
            <span>{imageBlob ? 'Replace Screenshot' : 'Attach Error Screenshot'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              hidden
            />
          </label>

          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={lowVramMode}
              onChange={(e) => setLowVramMode(e.target.checked)}
            />
            <span>512px low-VRAM image mode</span>
          </label>
        </div>

        {imagePreviewUrl && (
          <div className="screenshot-quarantine">
            <div className="quarantine-head">
              <span>
                <FileImage size={14} /> Quarantined in IndexedDB (never uploaded)
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setImageBlob(undefined)}
                aria-label="Remove screenshot"
              >
                <X size={14} />
              </button>
            </div>
            <img
              src={imagePreviewUrl}
              alt="Quarantined local screenshot preview"
              className="screenshot-thumb"
            />
          </div>
        )}

        <div className="form-actions">
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || !rawText.trim()}
          >
            <Lock size={15} />
            {busy ? 'Scrubbing Locally...' : 'Seal Locally (0 B Egress)'}
          </button>

          <button
            type="button"
            className="btn-secondary"
            disabled={probeBusy}
            onClick={() => void onRunHybridProbe(SYNTHETIC_SAMPLES[0]!)}
            title="Exercises InferenceMode.PREFER_ON_DEVICE strictly on fake synthetic data"
          >
            <FlaskConical size={15} />
            {probeBusy ? 'Probing...' : 'Test PREFER_ON_DEVICE (Synthetic)'}
          </button>
        </div>
      </form>

      {(probeResult || probeError) && (
        <div className="probe-box">
          <div className="probe-head">
            <strong>Synthetic Hybrid Probe (`InferenceMode.PREFER_ON_DEVICE`)</strong>
            {probeResult && (
              <code>
                inferenceSource: {probeResult.inferenceSource} · {probeResult.latencyMs} ms
              </code>
            )}
          </div>
          {probeError ? (
            <p className="error-text">{probeError}</p>
          ) : (
            <pre className="wire-pre">{probeResult?.output}</pre>
          )}
        </div>
      )}
    </section>
  );
}
