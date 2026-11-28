import type { LocalStatus, VaultRecord } from '@/domain/types';

const DB_NAME = 'veil_vault';
const DB_VERSION = 1;
const STORE_NAME = 'incidents';

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'incidentId' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Failed to open local IndexedDB vault.'));
  });
}

function wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

export async function saveVaultRecord(record: VaultRecord): Promise<void> {
  const db = await openVaultDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_NAME).put(record));
  } finally {
    db.close();
  }
}

export async function getVaultRecord(
  incidentId: string,
): Promise<VaultRecord | undefined> {
  const db = await openVaultDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const result = await wrapRequest(
      tx.objectStore(STORE_NAME).get(incidentId),
    );
    return result as VaultRecord | undefined;
  } finally {
    db.close();
  }
}

export async function listVaultRecords(): Promise<VaultRecord[]> {
  const db = await openVaultDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const records = (await wrapRequest(
      tx.objectStore(STORE_NAME).getAll(),
    )) as VaultRecord[];
    return records.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function listQueuedIncidents(): Promise<VaultRecord[]> {
  const all = await listVaultRecords();
  return all.filter((r) => r.status === 'QUEUED_FOR_CLOUD');
}

export async function updateIncidentStatus(
  incidentId: string,
  status: LocalStatus,
): Promise<VaultRecord | undefined> {
  const existing = await getVaultRecord(incidentId);
  if (!existing) return undefined;
  const updated: VaultRecord = { ...existing, status };
  await saveVaultRecord(updated);
  return updated;
}

export async function deleteVaultRecord(incidentId: string): Promise<void> {
  const db = await openVaultDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_NAME).delete(incidentId));
  } finally {
    db.close();
  }
}
