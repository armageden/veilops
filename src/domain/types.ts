export type RawText = string & { readonly __brand: 'RawText' };
export type SealedText = string & { readonly __brand: 'SealedText' };

export function asRawText(value: string): RawText {
  return value as RawText;
}

export function asSealedText(value: string): SealedText {
  return value as SealedText;
}

export type EntityCategory =
  | 'KEY'
  | 'JWT'
  | 'CONN'
  | 'SECRET'
  | 'EMAIL'
  | 'IP'
  | 'PHONE'
  | 'SSN'
  | 'ORG'
  | 'PERSON'
  | 'HOST';

export type VaultMap = Record<string, string>;

export type LocalStatus =
  | 'CAPTURED_LOCAL'
  | 'SEALED_READY'
  | 'QUEUED_FOR_CLOUD'
  | 'DIAGNOSED';

export type Severity = 'SEV1' | 'SEV2' | 'SEV3';

export interface SanitizedIncidentPacket {
  incidentId: string;
  errorSignature: string;
  component: string;
  severity: Severity;
  headline: SealedText;
  sanitizedSummary: SealedText;
  compressedTrace: SealedText;
  visualSummary?: SealedText;
  redactedEntityTypes: string[];
  createdAt: number;
}

export interface PrivacyTelemetry {
  localEngine: 'gemini_nano' | 'deterministic_shield';
  textInferenceSource?: string;
  imageInferenceSource?: string;
  cloudInferenceSource?: string;
  rawBytesBlocked: number;
  scrubbedBytesSent: number;
  appCheckStatus: 'untested' | 'verified' | 'blocked' | 'dev_debug' | 'offline';
  nanoLatencyMs?: number;
  fallbackReason?: string;
}

export interface CloudDiagnosisResult {
  rootCause: SealedText;
  matchedPatternNote: SealedText;
  matchedIncidentCount: number;
  remediationSteps: SealedText[];
  customerReplyDraft: SealedText;
  modelUsed: string;
  inferenceSource: string;
  diagnosedAt: number;
}

export interface VaultRecord {
  incidentId: string;
  createdAt: number;
  status: LocalStatus;
  rawText: RawText;
  rawImageBlob?: Blob;
  vaultMap: VaultMap;
  sanitizedPacket: SanitizedIncidentPacket;
  telemetry: PrivacyTelemetry;
  diagnosis?: CloudDiagnosisResult;
}

export interface SyntheticSample {
  id: string;
  label: string;
  description: string;
  rawText: RawText;
  screenshotScenario?: 'auth_jwt' | 'stripe_webhook';
}
