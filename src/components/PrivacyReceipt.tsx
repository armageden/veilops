import { useState } from 'react';
import { ChevronDown, ShieldCheck, Cpu, Cloud } from 'lucide-react';
import type { PrivacyTelemetry } from '@/domain/types';

interface PrivacyReceiptProps {
  telemetry: PrivacyTelemetry;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function PrivacyReceipt({ telemetry }: PrivacyReceiptProps) {
  const [expanded, setExpanded] = useState(false);

  const isNano = telemetry.localEngine === 'gemini_nano';

  return (
    <div className="privacy-receipt">
      <button
        type="button"
        className="receipt-pill"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <ShieldCheck size={15} className="icon-green" />
        <span>0 B raw egress</span>
        <span className="pill-divider">·</span>
        {isNano ? <Cpu size={14} /> : <ShieldCheck size={14} />}
        <span>
          {isNano
            ? `Nano (${telemetry.textInferenceSource ?? 'on_device'})`
            : 'Local Shield'}
        </span>
        {telemetry.cloudInferenceSource && (
          <>
            <span className="pill-divider">·</span>
            <Cloud size={14} />
            <span>{telemetry.cloudInferenceSource}</span>
          </>
        )}
        <ChevronDown size={14} className={expanded ? 'rotated' : ''} />
      </button>

      {expanded && (
        <div className="receipt-popover">
          <div className="receipt-row">
            <span>Raw bytes blocked locally</span>
            <strong>{formatBytes(telemetry.rawBytesBlocked)}</strong>
          </div>
          <div className="receipt-row">
            <span>Scrubbed JSON sent to Cloud</span>
            <strong>{formatBytes(telemetry.scrubbedBytesSent)}</strong>
          </div>
          <div className="receipt-row">
            <span>Text inferenceSource</span>
            <code>{telemetry.textInferenceSource ?? 'deterministic_local'}</code>
          </div>
          {telemetry.imageInferenceSource && (
            <div className="receipt-row">
              <span>Screenshot inferenceSource</span>
              <code>{telemetry.imageInferenceSource}</code>
            </div>
          )}
          {telemetry.cloudInferenceSource && (
            <div className="receipt-row">
              <span>Cloud RCA inferenceSource</span>
              <code>{telemetry.cloudInferenceSource}</code>
            </div>
          )}
          <div className="receipt-row">
            <span>Firebase App Check</span>
            <code>{telemetry.appCheckStatus}</code>
          </div>
          {telemetry.nanoLatencyMs !== undefined && (
            <div className="receipt-row">
              <span>Local triage latency</span>
              <strong>{telemetry.nanoLatencyMs} ms</strong>
            </div>
          )}
          {telemetry.fallbackReason && (
            <p className="receipt-note">{telemetry.fallbackReason}</p>
          )}
        </div>
      )}
    </div>
  );
}
