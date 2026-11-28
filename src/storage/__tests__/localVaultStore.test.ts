import { describe, expect, it } from 'vitest';
import { asRawText, asSealedText, type VaultRecord } from '@/domain/types';
import {
  deleteVaultRecord,
  getVaultRecord,
  listQueuedIncidents,
  listVaultRecords,
  saveVaultRecord,
  updateIncidentStatus,
} from '@/storage/localVaultStore';

function makeRecord(id: string, createdAt: number): VaultRecord {
  return {
    incidentId: id,
    createdAt,
    status: 'SEALED_READY',
    rawText: asRawText('raw secret sk_live_123456789012'),
    vaultMap: { '[[KEY_1]]': 'sk_live_123456789012' },
    sanitizedPacket: {
      incidentId: id,
      errorSignature: 'sig_12345678',
      component: 'auth-gateway',
      severity: 'SEV1',
      headline: asSealedText('Leak [[KEY_1]]'),
      sanitizedSummary: asSealedText('Masked [[KEY_1]]'),
      compressedTrace: asSealedText(''),
      redactedEntityTypes: ['KEY'],
      createdAt,
    },
    telemetry: {
      localEngine: 'deterministic_shield',
      rawBytesBlocked: 30,
      scrubbedBytesSent: 0,
      appCheckStatus: 'untested',
    },
  };
}

describe('localVaultStore', () => {
  it('persists, sorts, queues, updates, and wipes records in isolated IndexedDB', async () => {
    await saveVaultRecord(makeRecord('inc-1', 1000));
    await saveVaultRecord(makeRecord('inc-2', 2000));

    const loaded = await getVaultRecord('inc-1');
    expect(loaded?.vaultMap['[[KEY_1]]']).toBe('sk_live_123456789012');

    const listed = await listVaultRecords();
    expect(listed.map((r) => r.incidentId)).toEqual(['inc-2', 'inc-1']);

    await updateIncidentStatus('inc-1', 'QUEUED_FOR_CLOUD');
    const queued = await listQueuedIncidents();
    expect(queued.map((r) => r.incidentId)).toEqual(['inc-1']);

    await deleteVaultRecord('inc-1');
    await deleteVaultRecord('inc-2');
    expect(await listVaultRecords()).toEqual([]);
  });
});
