import { useState } from 'react';
import { AlertTriangle, Check, Copy, RefreshCw, Sparkles } from 'lucide-react';
import type { VaultRecord } from '@/domain/types';
import { RehydratedText } from '@/components/RehydratedText';

interface DiagnosePanelProps {
  record: VaultRecord;
  cloudError: { code: string; message: string } | null;
  onRetryCloud: (record: VaultRecord) => Promise<void>;
}

export function DiagnosePanel({
  record,
  cloudError,
  onRetryCloud,
}: DiagnosePanelProps) {
  const [showSealedOnly, setShowSealedOnly] = useState(false);
  const [copiedReply, setCopiedReply] = useState(false);

  const { diagnosis, vaultMap } = record;

  async function handleCopyReply() {
    if (!diagnosis) return;
    let rendered = String(diagnosis.customerReplyDraft);
    for (const [token, val] of Object.entries(vaultMap)) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      rendered = rendered.replace(new RegExp(`\`?${escaped}\`?`, 'gi'), val);
    }
    await navigator.clipboard.writeText(rendered);
    setCopiedReply(true);
    setTimeout(() => setCopiedReply(false), 1800);
  }

  return (
    <section className="panel diagnose-panel">
      <div className="panel-header">
        <div>
          <span className="step-tag">Step 3 · Cloud RCA &amp; Local Re-Hydration</span>
          <h2>Diagnose &amp; Act</h2>
        </div>

        {diagnosis && (
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={showSealedOnly}
              onChange={(e) => setShowSealedOnly(e.target.checked)}
            />
            <span>Show raw cloud placeholders</span>
          </label>
        )}
      </div>

      {cloudError && (
        <div className="alert-banner">
          <AlertTriangle size={16} />
          <div>
            <strong>
              {cloudError.code === 'APP_CHECK_BLOCKED'
                ? 'App Check Blocked Cloud Request'
                : cloudError.code === 'OFFLINE'
                  ? 'Offline — Queued Locally'
                  : 'Cloud Escalation Notice'}
            </strong>
            <p>{cloudError.message}</p>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => void onRetryCloud(record)}
            >
              <RefreshCw size={13} />
              Retry Cloud Diagnose
            </button>
          </div>
        </div>
      )}

      {!diagnosis && !cloudError && (
        <p className="muted-caption">
          Review the sealed packet above and click{' '}
          <strong>Approve &amp; Diagnose in Cloud</strong> to correlate against
          sanitized Firestore history via <code>gemini-3.8-flash</code> and
          re-hydrate the runbook locally.
        </p>
      )}

      {diagnosis && (
        <div className="diagnosis-body">
          <div className="meta-row">
            <span>
              Model: <code>{diagnosis.modelUsed}</code>
            </span>
            <span>
              inferenceSource: <code>{diagnosis.inferenceSource}</code>
            </span>
            <span>
              Correlated Firestore matches:{' '}
              <strong>{diagnosis.matchedIncidentCount}</strong>
            </span>
          </div>

          <div className="diag-block">
            <h3>Matched Historical Pattern</h3>
            <p>
              <RehydratedText
                text={diagnosis.matchedPatternNote}
                vaultMap={vaultMap}
                showSealedOnly={showSealedOnly}
              />
            </p>
          </div>

          <div className="diag-block">
            <h3>
              <Sparkles size={15} /> Root Cause Analysis
            </h3>
            <p>
              <RehydratedText
                text={diagnosis.rootCause}
                vaultMap={vaultMap}
                showSealedOnly={showSealedOnly}
              />
            </p>
          </div>

          <div className="diag-block">
            <h3>Remediation Runbook</h3>
            <ol className="runbook-list">
              {diagnosis.remediationSteps.map((step, i) => (
                <li key={i}>
                  <RehydratedText
                    text={step}
                    vaultMap={vaultMap}
                    showSealedOnly={showSealedOnly}
                  />
                </li>
              ))}
            </ol>
          </div>

          <div className="diag-block">
            <div className="reply-head">
              <h3>Customer Reply Draft (Re-Hydrated Locally)</h3>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void handleCopyReply()}
              >
                {copiedReply ? <Check size={13} /> : <Copy size={13} />}
                {copiedReply ? 'Copied' : 'Copy Re-Hydrated Reply'}
              </button>
            </div>
            <div className="reply-box">
              <RehydratedText
                text={diagnosis.customerReplyDraft}
                vaultMap={vaultMap}
                showSealedOnly={showSealedOnly}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
