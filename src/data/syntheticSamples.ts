import { asRawText, type Severity, type SyntheticSample } from '@/domain/types';
import { computeErrorSignature } from '@/engine/compressor';

const AUTH_SAMPLE_RAW = asRawText(`Customer: Elena Vance
Organization: Northstar Logistics Corp
Contact: elena.vance@northstar-demo.example
Host: auth-edge.northstar.internal

Ticket Note:
Urgent SEV1 — our SSO callback fails with 401 and our edge proxy printed customer session headers into support telemetry.
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzQ0OTIiLCJvcmciOiJub3J0aHN0YXIifQ.dGVzdHNpZ25hdHVyZTEyMzQ1Njc4OTA
api_key=NorthstarDemoApiKeyXk9mTq2vR8wZ5nJ3pL7c

Error: JwtAudienceMismatchError: token audience mismatch on auth-edge.northstar.internal (client ip 203.0.113.42)
    at verifySessionJwt (/srv/auth/src/middleware/verifyJwt.ts:84:19)
    at handleSsoCallback (/srv/auth/src/routes/ssoCallback.ts:41:11)
    at Layer.handle [as handle_request] (/srv/auth/node_modules/express/lib/router/layer.js:95:5)
    at next (/srv/auth/node_modules/express/lib/router/route.js:149:13)
    at processTicksAndRejections (node:internal/process/task_queues:95:5)
    at runAuthPipeline (/srv/auth/src/server.ts:118:7)`);

const STRIPE_SAMPLE_RAW = asRawText(`Customer: Marcus Chen
Organization: Meridian Health Systems
Contact: marcus.chen@meridian-demo.example

Ticket Note:
Billing webhooks started returning HTTP 400 after rotating our gateway container on billing-gw.meridian.prod (198.51.100.14).
webhook_secret=MeridianDemoWhsecXk9mTq2vR8wZ5nJ3pL7c

Error: StripeSignatureVerificationError: No signatures found matching the expected signature for payload
    at verifyWebhookSignature (/app/billing/src/webhooks/stripeHandler.ts:52:15)
    at expressRawMiddleware (/app/billing/node_modules/body-parser/lib/types/json.js:120:9)
    at routePaymentEvent (/app/billing/src/routes/webhooks.ts:29:14)`);

const POSTGRES_SAMPLE_RAW = asRawText(`Reporter: Priya Nair
Organization: Cobalt Freight Labs
Contact: priya@cobalt-demo.example

Ticket Note:
Checkout latency spiked to 30s and order writes fail under peak load on db-primary.cobalt.internal.
DATABASE_URL=postgres://svc_orders:CobaltDemoPass8844!@10.24.8.15:5432/orders_prod
Git commit sha: 9f8e7d6c5b4a3210fedcba9876543210abcdef12

Error: TimeoutError: Knex: Timeout acquiring a connection. The pool is probably full.
    at Pool._acquireOnly (/app/orders/node_modules/tarn/dist/Pool.js:312:18)
    at Pool.acquire (/app/orders/node_modules/pg-pool/index.js:144:21)
    at acquireOrderConnection (/app/orders/src/db/poolManager.ts:67:22)
    at createOrderRecord (/app/orders/src/services/orderService.ts:104:9)
    at postOrderHandler (/app/orders/src/routes/orders.ts:48:11)`);

export const SYNTHETIC_SAMPLES: SyntheticSample[] = [
  {
    id: 'sample-auth-jwt',
    label: 'SSO JWT Leak + Error Screenshot',
    description:
      'Auth 401 failure with Bearer JWT, live key, customer org, and an attached browser screenshot containing fake credentials.',
    rawText: AUTH_SAMPLE_RAW,
    screenshotScenario: 'auth_jwt',
  },
  {
    id: 'sample-stripe-webhook',
    label: 'Stripe Webhook Signature Error',
    description:
      'Payment webhook HTTP 400 with whsec_ key, internal IP, customer email, and body-parser middleware trace.',
    rawText: STRIPE_SAMPLE_RAW,
    screenshotScenario: 'stripe_webhook',
  },
  {
    id: 'sample-postgres-pool',
    label: 'Postgres Pool Exhaustion (Matches History)',
    description:
      'Production connection URI, vendor frames to compress, plus a benign git commit SHA that should NOT false-positive.',
    rawText: POSTGRES_SAMPLE_RAW,
  },
];

export interface SeedFirestoreIncident {
  docId: string;
  errorSignature: string;
  component: string;
  severity: Severity;
  headline: string;
  sanitizedSummary: string;
  redactedEntityTypes: string[];
  diagnosisSummary: string;
}

export const SEED_FIRESTORE_HISTORY: SeedFirestoreIncident[] = [
  {
    docId: 'seed-postgres-pool-01',
    errorSignature: computeErrorSignature(POSTGRES_SAMPLE_RAW),
    component: 'postgres-pool',
    severity: 'SEV1',
    headline: 'Pool exhaustion on [[HOST_1]] during burst writes',
    sanitizedSummary:
      '[[ORG_1]] reported 30s checkout timeouts against [[CONN_1]] when connection pool size defaulted to 10.',
    redactedEntityTypes: ['ORG', 'HOST', 'CONN'],
    diagnosisSummary:
      'Unclosed transactions in createOrderRecord combined with idleTimeoutMillis=0 starved pool slots. Raising max pool size to 30 and wrapping writes in try/finally release resolved the outage.',
  },
  {
    docId: 'seed-postgres-pool-02',
    errorSignature: computeErrorSignature(POSTGRES_SAMPLE_RAW),
    component: 'postgres-pool',
    severity: 'SEV2',
    headline: 'Knex pool acquire timeout after replica failover',
    sanitizedSummary:
      'Connections held stale sockets to [[IP_1]] after primary switchover on [[ORG_1]].',
    redactedEntityTypes: ['IP', 'ORG'],
    diagnosisSummary:
      'Adding reapIntervalMillis=1000 and validateConnection before checkout prevented stale socket lockups after failover.',
  },
  {
    docId: 'seed-auth-jwt-01',
    errorSignature: computeErrorSignature(AUTH_SAMPLE_RAW),
    component: 'auth-gateway',
    severity: 'SEV1',
    headline: 'SSO callback 401 audience mismatch on [[HOST_1]]',
    sanitizedSummary:
      '[[ORG_1]] callback passed v2 issuer URI while verifySessionJwt expected legacy audience.',
    redactedEntityTypes: ['ORG', 'HOST', 'JWT'],
    diagnosisSummary:
      'Support both current and rotated OIDC audience claims in verifySessionJwt and strip Authorization headers from error serializers.',
  },
  {
    docId: 'seed-stripe-01',
    errorSignature: computeErrorSignature(STRIPE_SAMPLE_RAW),
    component: 'billing-webhook',
    severity: 'SEV2',
    headline: 'Stripe webhook HMAC verification failure on parsed JSON body',
    sanitizedSummary:
      '[[ORG_1]] webhook route parsed JSON before signature check, altering raw byte payload.',
    redactedEntityTypes: ['ORG', 'KEY'],
    diagnosisSummary:
      'Mount express.raw({ type: "application/json" }) specifically on the webhook route before global JSON body parsing.',
  },
];

/**
 * Generates a realistic synthetic error screenshot PNG Blob via canvas for demo
 * testing so judges can verify multimodal local extraction and post-scrubbing.
 */
export async function generateSyntheticScreenshotBlob(
  scenario: 'auth_jwt' | 'stripe_webhook',
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 920;
  canvas.height = 520;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Blob(['synthetic-screenshot-fallback'], { type: 'image/png' });
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(28, 28, 864, 464);

  ctx.fillStyle = '#ef4444';
  ctx.fillRect(28, 28, 864, 44);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(
    scenario === 'auth_jwt'
      ? 'DevTools Network Capture — 401 SSO Callback Failure'
      : 'Gateway Console — 400 Stripe Webhook Signature Mismatch',
    48,
    56,
  );

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '15px monospace';
  const lines =
    scenario === 'auth_jwt'
      ? [
          'Endpoint: https://auth-edge.northstar.internal/v1/sso/callback',
          'Customer: Northstar Logistics Corp (ops-lead@northstar-demo.example)',
          'Status: 401 Unauthorized — JwtAudienceMismatchError',
          'Header X-Debug-Api-Key: AIzaSyDemoFakeKeyForTesting123456',
          'Client IP: 203.0.113.42',
          'Note: Raw screenshot stays quarantined in local IndexedDB.',
        ]
      : [
          'Endpoint: https://billing-gw.meridian.prod/webhooks/stripe',
          'Customer: Meridian Health Systems (billing@meridian-demo.example)',
          'Status: 400 Bad Request — StripeSignatureVerificationError',
          'Webhook Secret Header: whsec_demoMeridian9988776655443322',
          'Reason: Raw body mutated by JSON middleware prior to HMAC check.',
        ];

  lines.forEach((line, idx) => {
    ctx.fillStyle = idx === 3 ? '#fca5a5' : '#e2e8f0';
    ctx.fillText(line, 52, 118 + idx * 46);
  });

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png');
  });

  return blob ?? new Blob(['synthetic-png'], { type: 'image/png' });
}
