import { describe, expect, it } from 'vitest';
import { asSealedText } from '@/domain/types';
import { rehydrateToSegments } from '@/engine/rehydrate';

describe('rehydrateToSegments', () => {
  it('returns empty array for empty input and handles plain text with no tokens', () => {
    expect(rehydrateToSegments(asSealedText(''), {})).toEqual([]);
    expect(rehydrateToSegments(asSealedText('No tokens here.'), {})).toEqual([
      { kind: 'text', value: 'No tokens here.' },
    ]);
  });

  it('re-hydrates tokens case-insensitively and tolerates markdown backticks', () => {
    const vaultMap = {
      '[[ORG_1]]': 'Northstar Logistics Corp',
      '[[KEY_1]]': 'sk_live_demo9988',
    };

    const segments = rehydrateToSegments(
      asSealedText('Rotate `[[key_1]]` for [[org_1]] and verify [[UNKNOWN_9]].'),
      vaultMap,
    );

    const rendered = segments.map((s) => s.value).join('');
    expect(rendered).toBe(
      'Rotate sk_live_demo9988 for Northstar Logistics Corp and verify [[UNKNOWN_9]].',
    );
    expect(segments.filter((s) => s.kind === 'rehydrated')).toHaveLength(2);
  });

  it('keeps HTML-like text strictly as plain text segments', () => {
    const segments = rehydrateToSegments(
      asSealedText('Payload for [[ORG_1]]: <script>alert(1)</script>'),
      { '[[ORG_1]]': 'Acme <Corp>' },
    );
    expect(
      segments.every((s) => s.kind === 'text' || s.kind === 'rehydrated'),
    ).toBe(true);
    expect(segments[2]?.value).toBe(': <script>alert(1)</script>');
  });
});
