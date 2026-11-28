import type { SealedText, VaultMap } from '@/domain/types';

export type RehydratedSegment =
  | { kind: 'text'; value: string }
  | { kind: 'rehydrated'; token: string; value: string };

const TOKEN_MATCH_RE = /`?(\[\[[A-Za-z0-9_]+\]\])`?/g;

/**
 * Matches placeholder tokens case-insensitively (tolerating accidental markdown
 * backticks around tokens) and returns structured React-safe segments.
 */
export function rehydrateToSegments(
  sealedText: SealedText | string,
  vaultMap: VaultMap,
): RehydratedSegment[] {
  if (!sealedText) return [];

  const lookup = new Map<string, { canonicalToken: string; value: string }>();
  for (const [token, val] of Object.entries(vaultMap)) {
    lookup.set(token.toUpperCase(), { canonicalToken: token, value: val });
  }

  const segments: RehydratedSegment[] = [];
  let cursor = 0;

  for (const match of sealedText.matchAll(TOKEN_MATCH_RE)) {
    const fullMatch = match[0];
    const tokenInner = match[1];
    const index = match.index ?? 0;

    if (!tokenInner) continue;
    const found = lookup.get(tokenInner.toUpperCase());
    if (!found) continue;

    if (index > cursor) {
      segments.push({
        kind: 'text',
        value: sealedText.slice(cursor, index),
      });
    }

    segments.push({
      kind: 'rehydrated',
      token: found.canonicalToken,
      value: found.value,
    });

    cursor = index + fullMatch.length;
  }

  if (cursor < sealedText.length) {
    segments.push({
      kind: 'text',
      value: sealedText.slice(cursor),
    });
  }

  return segments;
}
