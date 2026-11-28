import { useState } from 'react';
import { CloudUpload, Eye, EyeOff, Trash2, WifiOff } from 'lucide-react';
import type { VaultMap, VaultRecord } from '@/domain/types';
import { PrivacyReceipt } from '@/components/PrivacyReceipt';

interface SealGateCardProps {
  record: VaultRecord;
  isOnline: boolean;
  diagnosing: boolean;
  onApproveAndDiagnose: (record: VaultRecord) => Promise<void>;
  onQueueOffline: (record: VaultRecord) => Promise<void>;
  onDelete: (incidentId: string) => Promise<void>;
}

const SEALED_CHIP_RE = /(\[\[[A-Z]+_\d+\]\])/g;

function SealedTextWithChips({
  text,
  vaultMap,
}: {
  text: string;
  vaultMap: VaultMap;
}) {
  const parts = text.split(SEALED_CHIP_RE);
  return (
    <span>
      {parts.map((part, idx) =>
        part in vaultMap ? (
          <span
            key={idx}
            className="sealed-chip"
            title={`Masked locally: "${vaultMap[part]}"`}
          >
            {part}
          </span>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </span>
  );
}

export function SealGateCard({
  record,
  isOnline,
  diagnosing,
  onApproveAndDiagnose,
  onQueueOffline,
  onDelete,
}: SealGateCardProps) {
  const [showWirePayload, setShowWirePayload] = useState(false);

  const { sanitizedPacket, vaultMap, telemetry } = record;
  const vaultEntries = Object.entries(vaultMap);

  return (
    <section className="panel seal-panel">
      <div className="panel-header">
        <div>
          <span className="step-tag">Step 2 · Seal Gate</span>
          <h2>
            <span className={`sev-pill sev-${sanitizedPacket.severity.toLowerCase()}`}>
              {sanitizedPacket.severity}
            </span>{' '}
            <SealedTextWithChips text={sanitizedPacket.headline} vaultMap={vaultMap} />
          </h2>
        </div>
        <PrivacyReceipt telemetry={telemetry} />
      </div>

      <div className="meta-row">
        <span>
          Component: <code>{sanitizedPacket.component}</code>
        </span>
        <span>
          Signature: <code>{sanitizedPacket.errorSignature}</code>
        </span>
        <span>
          Masked tokens: <strong>{vaultEntries.length}</strong>
        </span>
        <span>
          Status: <strong>{record.status}</strong>
        </span>
      </div>

      <div className="sealed-summary-box">
        <h3>Sanitized Summary (Safe to Escalate)</h3>
        <p className="pre-wrap">
          <SealedTextWithChips
            text={sanitizedPacket.sanitizedSummary}
            vaultMap={vaultMap}
          />
        </p>
        {sanitizedPacket.visualSummary && (
          <div className="visual-summary-box">
            <strong>Extracted Visual Summary (from local screenshot):</strong>
            <p>
              <SealedTextWithChips
                text={sanitizedPacket.visualSummary}
                vaultMap={vaultMap}
              />
            </p>
          </div>
        )}
      </div>

      {vaultEntries.length > 0 && (
        <div className="vault-chips-grid">
          <span className="field-label">Local Vault Map (never leaves browser):</span>
          <div className="vault-chip-list">
            {vaultEntries.map(([token, rawVal]) => (
              <span key={token} className="vault-pair">
                <code>{token}</code>
                <span>→</span>
                <span className="vault-secret">{rawVal}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="drawer-toggle-row">
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setShowWirePayload((v) => !v)}
        >
          {showWirePayload ? <EyeOff size={14} /> : <Eye size={14} />}
          {showWirePayload
            ? 'Hide Exact Wire Payload'
            : 'Inspect Wire Payload (Exact JSON sent to Cloud)'}
        </button>
      </div>

      {showWirePayload && (
        <pre className="wire-pre">
          {JSON.stringify(sanitizedPacket, null, 2)}
        </pre>
      )}

      <div className="form-actions">
        {isOnline ? (
          <button
            type="button"
            className="btn-primary"
            disabled={diagnosing}
            onClick={() => void onApproveAndDiagnose(record)}
          >
            <CloudUpload size={15} />
            {diagnosing
              ? 'Diagnosing in Cloud...'
              : 'Approve & Diagnose in Cloud (ONLY_IN_CLOUD)'}
          </button>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void onQueueOffline(record)}
          >
            <WifiOff size={15} />
            Queue Sealed Packet for Cloud Sync
          </button>
        )}

        <button
          type="button"
          className="btn-danger-ghost"
          onClick={() => void onDelete(record.incidentId)}
        >
          <Trash2 size={14} />
          Wipe Local Incident
        </button>
      </div>
    </section>
  );
}
