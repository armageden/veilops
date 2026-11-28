import { describe, expect, it } from 'vitest';
import { asRawText } from '@/domain/types';
import {
  escapeUserPlaceholders,
  extractHeuristicEntities,
  maskEntityList,
  scrubStructuredSecrets,
} from '@/engine/scrubber';

describe('scrubber', () => {
  it('neutralizes user-supplied [[TOKEN]] injection sequences', () => {
    const raw = asRawText('Malicious input [[KEY_1]] and [[ORG_2]]');
    const escaped = escapeUserPlaceholders(raw);
    expect(escaped).not.toContain('[[KEY_1]]');
    expect(escaped).toContain('⟦KEY_1⟧');
  });

  it('masks structured credentials, JWTs, connection strings, emails, IPs, SSNs, and phones', () => {
    const raw = asRawText(
      [
        'Contact: alice@example.com from 203.0.113.9 (not ip 999.999.1.1)',
        'Phone: +1-415-555-0199 SSN: 123-45-6789',
        'Authorization: Bearer mySuperSecretBearerValue9876',
        'JWT: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF1234567890',
        'Stripe: sk_live_demoTestKey9988776655',
        'DB: postgres://admin:SecretPass123@10.0.0.5:5432/app_db',
      ].join('\n'),
    );

    const res = scrubStructuredSecrets(raw);
    expect(res.sealedText).not.toContain('alice@example.com');
    expect(res.sealedText).not.toContain('203.0.113.9');
    expect(res.sealedText).toContain('999.999.1.1');
    expect(res.sealedText).not.toContain('415-555-0199');
    expect(res.sealedText).not.toContain('123-45-6789');
    expect(res.sealedText).not.toContain('mySuperSecretBearerValue9876');
    expect(res.sealedText).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(res.sealedText).not.toContain('sk_live_demoTestKey9988776655');
    expect(res.sealedText).not.toContain('SecretPass123');
    expect(Object.keys(res.vaultMap).length).toBeGreaterThanOrEqual(7);

    // Reusing existing vault reuses identical token IDs without counter reset
    const repeat = scrubStructuredSecrets('Repeat alice@example.com', res.vaultMap);
    expect(repeat.sealedText).toContain('[[EMAIL_1]]');
  });

  it('avoids false positives on git SHAs, UUIDs, and low-entropy tokens while masking context-keyed secrets', () => {
    const raw = asRawText(
      [
        'commit=9f8e7d6c5b4a3210fedcba9876543210abcdef12',
        'request_id=550e8400-e29b-41d4-a716-446655440000',
        'token=aaaaaaaaaaaa',
        'api_key=X9kL2pQ7zM4nR8vT1wY5',
      ].join('\n'),
    );

    const res = scrubStructuredSecrets(raw);
    expect(res.sealedText).toContain('9f8e7d6c5b4a3210fedcba9876543210abcdef12');
    expect(res.sealedText).toContain('550e8400-e29b-41d4-a716-446655440000');
    expect(res.sealedText).toContain('token=aaaaaaaaaaaa');
    expect(res.sealedText).not.toContain('X9kL2pQ7zM4nR8vT1wY5');
  });

  it('applies semantic entities longest-first and catches leaked structured secrets in Pass 3', () => {
    const nanoOutput =
      'Northstar Logistics Corp failed for Elena Vance using sk_live_echoedSecret99887766';
    const res = maskEntityList(nanoOutput, [
      { value: 'Northstar', category: 'ORG' },
      { value: 'Northstar Logistics Corp', category: 'ORG' },
      { value: 'Elena Vance', category: 'PERSON' },
      { value: 'Error', category: 'ORG' },
      { value: 'x' },
      { value: '[[KEY_1]]' },
    ]);

    expect(res.sealedText).not.toContain('Northstar Logistics Corp');
    expect(res.sealedText).not.toContain('Elena Vance');
    expect(res.sealedText).not.toContain('sk_live_echoedSecret99887766');
  });

  it('extracts heuristic orgs, labeled contacts, and internal hostnames when Nano is off', () => {
    const entities = extractHeuristicEntities(
      'Customer: Marcus Chen\nOrg: Meridian Health Systems\nHost: api.meridian.internal',
    );
    const values = entities.map((e) => e.value);
    expect(values).toContain('Marcus Chen');
    expect(values).toContain('Meridian Health Systems');
    expect(values).toContain('api.meridian.internal');
  });

  it('infers EMAIL and HOST categories for untyped semantic entities', () => {
    const res = maskEntityList(
      'Reach out via ops@northstar-demo.example or auth-edge.internal',
      [{ value: 'ops@northstar-demo.example' }, { value: 'auth-edge.internal' }],
    );

    expect(res.sealedText).not.toContain('ops@northstar-demo.example');
    expect(res.sealedText).not.toContain('auth-edge.internal');
    const tokens = Object.keys(res.vaultMap).join(' ');
    expect(tokens).toContain('EMAIL');
    expect(tokens).toContain('HOST');
  });
});
