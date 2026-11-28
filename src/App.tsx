import { useCallback, useEffect, useState } from 'react';
import { CloudOff, Shield, Wifi } from 'lucide-react';
import type { RawText, SyntheticSample, VaultRecord } from '@/domain/types';
import {
  checkNanoAvailability,
  extractScreenshotWithNano,
  extractTextWithNano,
  runSyntheticHybridProbe,
} from '@/engine/nanoExtractor';
import { runLocalTriage } from '@/engine/triagePipeline';
import {
  deleteVaultRecord,
  listVaultRecords,
  saveVaultRecord,
  updateIncidentStatus,
} from '@/storage/localVaultStore';
import {
  CLOUD_GEMINI_MODEL,
  CloudAccessError,
  getConfiguredAiOrNull,
  isFirebaseConfigured,
} from '@/cloud/firebaseClient';
import { escalateToCloudDiagnosis } from '@/cloud/cloudDiagnose';
import { CapturePanel } from '@/components/CapturePanel';
import { SealGateCard } from '@/components/SealGateCard';
import { DiagnosePanel } from '@/components/DiagnosePanel';

export function App() {
  const [records, setRecords] = useState<VaultRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [nanoReady, setNanoReady] = useState(false);
  const [nanoDetail, setNanoDetail] = useState('Checking Chrome Prompt API...');
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [capturing, setCapturing] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [cloudError, setCloudError] = useState<{
    code: string;
    message: string;
  } | null>(null);

  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    output: string;
    inferenceSource: string;
    latencyMs: number;
  } | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const firebaseConfigured = isFirebaseConfigured();

  useEffect(() => {
    void checkNanoAvailability().then((res) => {
      setNanoReady(res.available);
      setNanoDetail(res.detail);
    });

    void listVaultRecords().then((saved) => {
      setRecords(saved);
      if (saved[0]) setSelectedId(saved[0].incidentId);
    });
  }, []);

  const handleCloudDiagnose = useCallback(async (record: VaultRecord) => {
    setDiagnosing(true);
    setCloudError(null);
    try {
      const res = await escalateToCloudDiagnosis(record.sanitizedPacket);
      const updated: VaultRecord = {
        ...record,
        status: 'DIAGNOSED',
        diagnosis: res.diagnosis,
        telemetry: {
          ...record.telemetry,
          cloudInferenceSource: res.diagnosis.inferenceSource,
          scrubbedBytesSent: res.scrubbedBytesSent,
          appCheckStatus: res.appCheckStatus,
        },
      };
      await saveVaultRecord(updated);
      setRecords((prev) =>
        prev.map((r) => (r.incidentId === updated.incidentId ? updated : r)),
      );
    } catch (err) {
      if (err instanceof CloudAccessError) {
        const nextStatus =
          err.code === 'OFFLINE' ? 'QUEUED_FOR_CLOUD' : record.status;
        const appCheckStatus =
          err.code === 'APP_CHECK_BLOCKED'
            ? 'blocked'
            : err.code === 'OFFLINE'
              ? 'offline'
              : record.telemetry.appCheckStatus;
        const updated: VaultRecord = {
          ...record,
          status: nextStatus,
          telemetry: { ...record.telemetry, appCheckStatus },
        };
        await saveVaultRecord(updated);
        setRecords((prev) =>
          prev.map((r) => (r.incidentId === updated.incidentId ? updated : r)),
        );
        setCloudError({ code: err.code, message: err.message });
      } else {
        setCloudError({
          code: 'CLOUD_FAILED',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      setDiagnosing(false);
    }
  }, []);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void listVaultRecords().then((all) => {
        const queued = all.filter((r) => r.status === 'QUEUED_FOR_CLOUD');
        if (queued[0]) {
          void handleCloudDiagnose(queued[0]);
        }
      });
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [handleCloudDiagnose]);

  async function handleCapture(input: {
    rawText: RawText;
    rawImageBlob?: Blob;
    imageMaxEdge: number;
  }) {
    setCapturing(true);
    setCloudError(null);
    try {
      const ai = getConfiguredAiOrNull();
      const record = await runLocalTriage(
        {
          isNanoAvailable: async () => {
            const report = await checkNanoAvailability();
            if (report.available && !ai) {
              return {
                available: false,
                detail:
                  'Chrome Nano detected, but Firebase .env.local is not configured for firebase/ai SDK. Running Deterministic Shield locally.',
              };
            }
            return report;
          },
          extractTextWithNano: ai
            ? (text) => extractTextWithNano(ai, text)
            : undefined,
          extractScreenshotWithNano: ai
            ? (jpeg) => extractScreenshotWithNano(ai, jpeg)
            : undefined,
        },
        input,
      );

      await saveVaultRecord(record);
      setRecords((prev) => [record, ...prev]);
      setSelectedId(record.incidentId);
    } finally {
      setCapturing(false);
    }
  }

  async function handleQueueOffline(record: VaultRecord) {
    const updated = await updateIncidentStatus(
      record.incidentId,
      'QUEUED_FOR_CLOUD',
    );
    if (updated) {
      setRecords((prev) =>
        prev.map((r) => (r.incidentId === updated.incidentId ? updated : r)),
      );
    }
  }

  async function handleDelete(incidentId: string) {
    await deleteVaultRecord(incidentId);
    setRecords((prev) => {
      const next = prev.filter((r) => r.incidentId !== incidentId);
      if (selectedId === incidentId) {
        setSelectedId(next[0]?.incidentId ?? null);
      }
      return next;
    });
    setCloudError(null);
  }

  async function handleRunHybridProbe(sample: SyntheticSample) {
    setProbeBusy(true);
    setProbeError(null);
    setProbeResult(null);
    try {
      const ai = getConfiguredAiOrNull();
      if (!ai) {
        throw new Error(
          'Configure Firebase .env.local first to run the firebase/ai PREFER_ON_DEVICE routing probe.',
        );
      }
      const res = await runSyntheticHybridProbe(
        ai,
        sample.rawText,
        CLOUD_GEMINI_MODEL,
      );
      setProbeResult(res);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbeBusy(false);
    }
  }

  const activeRecord =
    records.find((r) => r.incidentId === selectedId) ?? records[0] ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Shield size={20} className="brand-icon" />
          <div>
            <h1>VeilOps</h1>
            <span>Zero-Trust Support-to-Engineering Triage</span>
          </div>
        </div>

        <div className="topbar-status">
          {!firebaseConfigured && (
            <span className="status-badge badge-amber">
              .env.local unconfigured (Local Vault Active)
            </span>
          )}
          <span className={`status-badge ${isOnline ? 'badge-green' : 'badge-red'}`}>
            {isOnline ? <Wifi size={13} /> : <CloudOff size={13} />}
            {isOnline ? 'Online' : 'Offline Mode'}
          </span>
        </div>
      </header>

      <main className="workspace-grid">
        <aside className="vault-sidebar">
          <h3>Local IndexedDB Vault ({records.length})</h3>
          {records.length === 0 ? (
            <p className="muted-caption">
              No captured incidents yet. Load a synthetic preset or paste a ticket.
            </p>
          ) : (
            <ul className="vault-list">
              {records.map((rec) => (
                <li key={rec.incidentId}>
                  <button
                    type="button"
                    className={`vault-item ${
                      activeRecord?.incidentId === rec.incidentId ? 'active' : ''
                    }`}
                    onClick={() => {
                      setSelectedId(rec.incidentId);
                      setCloudError(null);
                    }}
                  >
                    <div className="vault-item-top">
                      <span
                        className={`sev-pill sev-${rec.sanitizedPacket.severity.toLowerCase()}`}
                      >
                        {rec.sanitizedPacket.severity}
                      </span>
                      <span className="vault-status">{rec.status}</span>
                    </div>
                    <div className="vault-item-title">
                      {rec.sanitizedPacket.headline}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <div className="main-flow">
          <CapturePanel
            nanoReady={nanoReady}
            nanoStatusDetail={nanoDetail}
            busy={capturing}
            onCapture={handleCapture}
            onRunHybridProbe={handleRunHybridProbe}
            probeResult={probeResult}
            probeError={probeError}
            probeBusy={probeBusy}
          />

          {activeRecord && (
            <>
              <SealGateCard
                record={activeRecord}
                isOnline={isOnline}
                diagnosing={diagnosing}
                onApproveAndDiagnose={handleCloudDiagnose}
                onQueueOffline={handleQueueOffline}
                onDelete={handleDelete}
              />

              <DiagnosePanel
                record={activeRecord}
                cloudError={cloudError}
                onRetryCloud={handleCloudDiagnose}
              />
            </>
          )}
        </div>
      </main>
    </div>
  );
}
export default App;
