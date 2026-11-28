import { getGenerativeModel, InferenceMode, Schema } from 'firebase/ai';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import {
  asSealedText,
  type CloudDiagnosisResult,
  type SanitizedIncidentPacket,
  type SealedText,
  type Severity,
} from '@/domain/types';
import {
  CloudAccessError,
  ensureCloudReady,
  type CloudContext,
} from '@/cloud/firebaseClient';
import { SEED_FIRESTORE_HISTORY } from '@/data/syntheticSamples';

const INCIDENTS_COLLECTION = 'incidents';

interface FirestoreSanitizedIncident {
  ownerUid: string;
  errorSignature: string;
  component: string;
  severity: Severity;
  headline: string;
  sanitizedSummary: string;
  visualSummary?: string;
  redactedEntityTypes: string[];
  diagnosisSummary?: string;
  isSeedDemo: boolean;
  createdAtMs?: number;
}

const diagnosisSchema = Schema.object({
  properties: {
    rootCause: Schema.string(),
    matchedPatternNote: Schema.string(),
    remediationSteps: Schema.array({ items: Schema.string() }),
    customerReplyDraft: Schema.string(),
  },
});

export async function seedDemoHistoryIfEmpty(
  db: Firestore,
  uid: string,
): Promise<void> {
  const existingQ = query(
    collection(db, INCIDENTS_COLLECTION),
    where('isSeedDemo', '==', true),
    limit(1),
  );
  const existingSnap = await getDocs(existingQ);
  if (!existingSnap.empty) return;

  await Promise.all(
    SEED_FIRESTORE_HISTORY.map((item) => {
      const payload: Record<string, unknown> = {
        ownerUid: uid,
        errorSignature: item.errorSignature,
        component: item.component,
        severity: item.severity,
        headline: item.headline,
        sanitizedSummary: item.sanitizedSummary,
        redactedEntityTypes: item.redactedEntityTypes,
        diagnosisSummary: item.diagnosisSummary,
        isSeedDemo: true,
        createdAt: serverTimestamp(),
      };
      return setDoc(doc(db, INCIDENTS_COLLECTION, item.docId), payload);
    }),
  );
}

async function fetchMatchedSanitizedHistory(
  db: Firestore,
  packet: SanitizedIncidentPacket,
  uid: string,
): Promise<FirestoreSanitizedIncident[]> {
  const col = collection(db, INCIDENTS_COLLECTION);

  // Separate owner and seed queries satisfy strict Firestore security rules
  // without requiring composite indexes on first run.
  const [ownerSigSnap, seedSigSnap] = await Promise.all([
    getDocs(
      query(
        col,
        where('errorSignature', '==', packet.errorSignature),
        where('ownerUid', '==', uid),
        limit(5),
      ),
    ),
    getDocs(
      query(
        col,
        where('errorSignature', '==', packet.errorSignature),
        where('isSeedDemo', '==', true),
        limit(5),
      ),
    ),
  ]);

  const byId = new Map<string, FirestoreSanitizedIncident>();
  for (const d of [...ownerSigSnap.docs, ...seedSigSnap.docs]) {
    if (d.id === packet.incidentId) continue;
    byId.set(d.id, d.data() as FirestoreSanitizedIncident);
  }

  if (byId.size < 2) {
    const [ownerCompSnap, seedCompSnap] = await Promise.all([
      getDocs(
        query(
          col,
          where('component', '==', packet.component),
          where('ownerUid', '==', uid),
          limit(5),
        ),
      ),
      getDocs(
        query(
          col,
          where('component', '==', packet.component),
          where('isSeedDemo', '==', true),
          limit(5),
        ),
      ),
    ]);
    for (const d of [...ownerCompSnap.docs, ...seedCompSnap.docs]) {
      if (d.id === packet.incidentId) continue;
      if (!byId.has(d.id)) {
        byId.set(d.id, d.data() as FirestoreSanitizedIncident);
      }
    }
  }

  return Array.from(byId.values()).slice(0, 5);
}

/**
 * Escalates ONLY the scrubbed SanitizedIncidentPacket to Cloud Gemini
 * (ONLY_IN_CLOUD) and persists ONLY sanitized fields to Firestore.
 */
export async function escalateToCloudDiagnosis(
  packet: SanitizedIncidentPacket,
): Promise<{
  diagnosis: CloudDiagnosisResult;
  appCheckStatus: CloudContext['appCheckStatus'];
  scrubbedBytesSent: number;
}> {
  const ctx = await ensureCloudReady();

  try {
    await seedDemoHistoryIfEmpty(ctx.db, ctx.uid);
    const history = await fetchMatchedSanitizedHistory(ctx.db, packet, ctx.uid);

    const sanitizedPromptPayload = {
      currentIncident: {
        errorSignature: packet.errorSignature,
        component: packet.component,
        severity: packet.severity,
        headline: packet.headline,
        sanitizedSummary: packet.sanitizedSummary,
        compressedTrace: packet.compressedTrace,
        visualSummary: packet.visualSummary ?? null,
      },
      matchedHistoricalIncidents: history.map((h) => ({
        errorSignature: h.errorSignature,
        component: h.component,
        severity: h.severity,
        headline: h.headline,
        sanitizedSummary: h.sanitizedSummary,
        priorResolution: h.diagnosisSummary ?? null,
      })),
    };

    const payloadJson = JSON.stringify(sanitizedPromptPayload);
    const scrubbedBytesSent = new TextEncoder().encode(payloadJson).length;

    const model = getGenerativeModel(ctx.ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: ctx.cloudModelName,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: diagnosisSchema,
          temperature: 0.2,
        },
      },
    });

    const prompt = [
      'You are a senior reliability engineer diagnosing a sanitized support incident.',
      'CRITICAL RULE: Preserve every placeholder token such as [[KEY_1]], [[ORG_1]], [[PERSON_1]], [[HOST_1]], [[EMAIL_1]], [[JWT_1]], [[CONN_1]] verbatim in your output so the client browser can re-hydrate them locally. Do not alter brackets or invent unmasked names.',
      'Correlate the current incident against any matchedHistoricalIncidents provided.',
      'Return JSON matching the schema: rootCause, matchedPatternNote, remediationSteps (3-5 concrete steps), and customerReplyDraft (concise professional update using placeholders).',
      '',
      payloadJson,
    ].join('\n');

    const result = await model.generateContent(prompt);
    const parsed = JSON.parse(result.response.text()) as {
      rootCause?: string;
      matchedPatternNote?: string;
      remediationSteps?: string[];
      customerReplyDraft?: string;
    };

    const inferenceSource =
      (result.response as unknown as { inferenceSource?: string })
        .inferenceSource ?? 'in_cloud';

    const diagnosis: CloudDiagnosisResult = {
      rootCause: asSealedText(
        parsed.rootCause ?? 'Unable to determine root cause from sanitized payload.',
      ),
      matchedPatternNote: asSealedText(
        parsed.matchedPatternNote ??
          (history.length > 0
            ? `Correlated against ${history.length} sanitized historical incident(s).`
            : 'No prior matching incidents found in Firestore yet.'),
      ),
      matchedIncidentCount: history.length,
      remediationSteps: Array.isArray(parsed.remediationSteps)
        ? parsed.remediationSteps.map((s): SealedText => asSealedText(String(s)))
        : [],
      customerReplyDraft: asSealedText(parsed.customerReplyDraft ?? ''),
      modelUsed: ctx.cloudModelName,
      inferenceSource,
      diagnosedAt: Date.now(),
    };

    // Persist ONLY sanitized packet fields (strictly matching firestore.rules allowlist)
    const firestoreDoc: Record<string, unknown> = {
      ownerUid: ctx.uid,
      errorSignature: packet.errorSignature,
      component: packet.component,
      severity: packet.severity,
      headline: String(packet.headline).slice(0, 300),
      sanitizedSummary: String(packet.sanitizedSummary).slice(0, 4000),
      redactedEntityTypes: packet.redactedEntityTypes.slice(0, 50),
      diagnosisSummary: String(diagnosis.rootCause).slice(0, 6000),
      isSeedDemo: false,
      createdAt: serverTimestamp(),
    };
    if (packet.visualSummary) {
      firestoreDoc.visualSummary = String(packet.visualSummary).slice(0, 2000);
    }

    await setDoc(
      doc(ctx.db, INCIDENTS_COLLECTION, packet.incidentId),
      firestoreDoc,
    );

    return {
      diagnosis,
      appCheckStatus: ctx.appCheckStatus,
      scrubbedBytesSent,
    };
  } catch (err) {
    if (err instanceof CloudAccessError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/app-check|appcheck|permission-denied|403/i.test(msg)) {
      throw new CloudAccessError(
        'APP_CHECK_BLOCKED',
        `Cloud request rejected by App Check or Firestore rules (${msg}). Verify App Check enforcement and debug token configuration.`,
      );
    }
    throw new CloudAccessError('CLOUD_FAILED', `Cloud diagnosis failed: ${msg}`);
  }
}
