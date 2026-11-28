import { useMemo } from 'react';
import type { SealedText, VaultMap } from '@/domain/types';
import { rehydrateToSegments } from '@/engine/rehydrate';

interface RehydratedTextProps {
  text: SealedText | string;
  vaultMap: VaultMap;
  showSealedOnly?: boolean;
}

/**
 * Renders either locally re-hydrated values (with safe React text segments)
 * or raw [[TOKEN]] placeholders so judges can verify both views safely.
 */
export function RehydratedText({
  text,
  vaultMap,
  showSealedOnly = false,
}: RehydratedTextProps) {
  const segments = useMemo(
    () => rehydrateToSegments(text, vaultMap),
    [text, vaultMap],
  );

  if (showSealedOnly) {
    return <span>{text}</span>;
  }

  return (
    <span>
      {segments.map((seg, idx) =>
        seg.kind === 'text' ? (
          <span key={idx}>{seg.value}</span>
        ) : (
          <mark
            key={`${seg.token}-${idx}`}
            className="rehydrated-chip"
            title={`Re-hydrated locally in browser from ${seg.token}`}
          >
            {seg.value}
          </mark>
        ),
      )}
    </span>
  );
}
