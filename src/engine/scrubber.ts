import {
  asSealedText,
  type EntityCategory,
  type RawText,
  type SealedText,
  type VaultMap,
} from '@/domain/types';

export interface ScrubResult {
  sealedText: SealedText;
  vaultMap: VaultMap;
  redactedCategories: EntityCategory[];
}

export interface SemanticEntityCandidate {
  value: string;
  category?: EntityCategory;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GIT_SHA_RE = /^[0-9a-f]{7,40}$/i;

const GENERIC_NON_PII = new Set([
  'error',
  'typeerror',
  'referenceerror',
  'syntaxerror',
  'rangeerror',
  'exception',
  'timeout',
  'service',
  'server',
  'client',
  'database',
  'postgres',
  'redis',
  'webhook',
  'stripe',
  'firebase',
  'chrome',
  'firefox',
  'safari',
  'json',
  'http',
  'https',
  'api',
  'auth',
  'node',
  'react',
  'unknown',
  'internal',
  'production',
  'staging',
  'customer',
  'support',
]);

/**
 * Neutralizes user-supplied `[[...]]` sequences so crafted ticket text cannot
 * collide with VeilOps placeholder tokens or spoof local re-hydration.
 */
export function escapeUserPlaceholders(raw: RawText | string): string {
  return raw.replace(/\[\[([A-Za-z0-9_:-]+)\]\]/g, '⟦$1⟧');
}

function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

class VaultBuilder {
  private readonly vault: VaultMap;
  private readonly valueToToken = new Map<string, string>();
  private readonly counters = new Map<EntityCategory, number>();
  private readonly categories = new Set<EntityCategory>();

  constructor(existingVault: VaultMap = {}) {
    this.vault = { ...existingVault };
    for (const [token, rawVal] of Object.entries(this.vault)) {
      this.valueToToken.set(rawVal, token);
      const match = /^\[\[([A-Z]+)_(\d+)\]\]$/.exec(token);
      if (match) {
        const cat = match[1] as EntityCategory;
        const num = Number(match[2]);
        this.counters.set(cat, Math.max(this.counters.get(cat) ?? 0, num));
        this.categories.add(cat);
      }
    }
  }

  seal(rawValue: string, category: EntityCategory): string {
    const trimmed = rawValue.trim();
    if (!trimmed) return rawValue;

    const existing = this.valueToToken.get(trimmed);
    if (existing) {
      this.categories.add(category);
      return existing;
    }

    const nextNum = (this.counters.get(category) ?? 0) + 1;
    this.counters.set(category, nextNum);
    const token = `[[${category}_${nextNum}]]`;

    this.vault[token] = trimmed;
    this.valueToToken.set(trimmed, token);
    this.categories.add(category);
    return token;
  }

  snapshot(): { vaultMap: VaultMap; redactedCategories: EntityCategory[] } {
    return {
      vaultMap: { ...this.vault },
      redactedCategories: Array.from(this.categories),
    };
  }
}

function isValidIPv4(candidate: string): boolean {
  const parts = candidate.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    const n = Number(p);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function isPlaceholderToken(value: string): boolean {
  return /^\[\[[A-Z]+_\d+\]\]$/.test(value);
}

/**
 * Deterministic regex + context-keyed entropy scrubber (Pass 1 and Pass 3).
 * Never runs on un-escaped raw strings without neutralizing `[[...]]` first.
 */
export function scrubStructuredSecrets(
  input: string,
  existingVault: VaultMap = {},
  options: { alreadyEscaped?: boolean } = {},
): ScrubResult {
  const builder = new VaultBuilder(existingVault);
  let text = options.alreadyEscaped ? input : escapeUserPlaceholders(input);

  // 1. Database / service connection URIs containing credentials
  text = text.replace(
    /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp|mssql)s?:\/\/[^\s"'`<>@]+:[^\s"'`<>@]+@[^\s"'`<>]+/gi,
    (match) => builder.seal(match, 'CONN'),
  );

  // 2. JSON Web Tokens
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    (match) => builder.seal(match, 'JWT'),
  );

  // 3. Known API key prefixes
  text = text.replace(
    /\b(?:(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|whsec_[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    (match) => builder.seal(match, 'KEY'),
  );

  // 4. Bearer / Basic auth headers
  text = text.replace(
    /\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{12,})/gi,
    (full, scheme: string, tokenVal: string) => {
      if (isPlaceholderToken(tokenVal)) return full;
      return `${scheme} ${builder.seal(tokenVal, 'SECRET')}`;
    },
  );

  // 5. Context-keyed secret assignments (ignores UUIDs & lowercase git SHAs)
  text = text.replace(
    /\b(api[_-]?key|secret(?:_key)?|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|signing[_-]?secret|webhook[_-]?secret|password|passwd|pwd|cookie|session[_-]?id|token)\b(\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{10,})(["']?)/gi,
    (
      full,
      label: string,
      sep: string,
      candidate: string,
      quote: string,
    ) => {
      if (isPlaceholderToken(candidate)) return full;
      if (UUID_RE.test(candidate) || GIT_SHA_RE.test(candidate)) return full;
      if (shannonEntropy(candidate) < 2.8 && candidate.length < 16) return full;
      return `${label}${sep}${builder.seal(candidate, 'SECRET')}${quote}`;
    },
  );

  // 6. Email addresses
  text = text.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    (match) => builder.seal(match, 'EMAIL'),
  );

  // 7. IPv4 addresses (skip version-like strings unless valid octets)
  text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (match) =>
    isValidIPv4(match) ? builder.seal(match, 'IP') : match,
  );

  // 8. SSNs
  text = text.replace(/\b\d{3}-\d{2}-\d{4}\b/g, (match) =>
    builder.seal(match, 'SSN'),
  );

  // 9. Phone numbers (requires country code or parenthesized/grouped separators)
  text = text.replace(
    /(?:\+\d{1,3}[-.\s])(?:\(?\d{2,4}\)?[-.\s]?){2,3}\d{3,4}\b|\(\d{3}\)\s?\d{3}[-.\s]\d{4}\b/g,
    (match) => builder.seal(match, 'PHONE'),
  );

  const { vaultMap, redactedCategories } = builder.snapshot();
  return {
    sealedText: asSealedText(text),
    vaultMap,
    redactedCategories,
  };
}

/**
 * Applies semantic entities discovered by on-device Nano (or local heuristics)
 * and re-runs structured scrubbing so no echoed secret survives Pass 2.
 */
export function maskEntityList(
  input: string,
  entities: SemanticEntityCandidate[],
  existingVault: VaultMap = {},
): ScrubResult {
  const builder = new VaultBuilder(existingVault);
  let text = input;

  const sorted = [...entities]
    .map((e) => ({
      value: e.value.trim(),
      category: e.category ?? inferCategory(e.value.trim()),
    }))
    .filter((e) => {
      if (e.value.length < 3) return false;
      if (isPlaceholderToken(e.value) || e.value.includes('[[')) return false;
      if (GENERIC_NON_PII.has(e.value.toLowerCase())) return false;
      if (UUID_RE.test(e.value) || GIT_SHA_RE.test(e.value)) return false;
      return true;
    })
    .sort((a, b) => b.value.length - a.value.length);

  for (const entity of sorted) {
    const escaped = entity.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryPrefix = /^[A-Za-z0-9_]/.test(entity.value) ? '\\b' : '';
    const boundarySuffix = /[A-Za-z0-9_]$/.test(entity.value) ? '\\b' : '';
    const re = new RegExp(
      `${boundaryPrefix}${escaped}${boundarySuffix}`,
      'gi',
    );
    text = text.replace(re, (matched) => builder.seal(matched, entity.category));
  }

  const afterEntities = builder.snapshot();
  const postStructured = scrubStructuredSecrets(text, afterEntities.vaultMap, {
    alreadyEscaped: true,
  });

  const combinedCats = new Set<EntityCategory>([
    ...afterEntities.redactedCategories,
    ...postStructured.redactedCategories,
  ]);

  return {
    sealedText: postStructured.sealedText,
    vaultMap: postStructured.vaultMap,
    redactedCategories: Array.from(combinedCats),
  };
}

function inferCategory(value: string): EntityCategory {
  if (/@/.test(value)) return 'EMAIL';
  if (/^[a-z0-9-]+\.[a-z0-9.-]+$/i.test(value)) return 'HOST';
  if (/\b(?:Inc|Corp|LLC|Ltd|Labs|Systems|Bank|Health|Cloud|Co)\b/i.test(value)) {
    return 'ORG';
  }
  return 'PERSON';
}

/**
 * Deterministic browser-local fallback for semantic PII (orgs, contacts,
 * internal hosts) when on-device Gemini Nano is unavailable.
 */
export function extractHeuristicEntities(
  sealedText: string,
): SemanticEntityCandidate[] {
  const found = new Map<string, EntityCategory>();

  const orgRe =
    /\b([A-Z][A-Za-z0-9&'-]+(?:\s+[A-Z][A-Za-z0-9&'-]+){0,3}\s+(?:Corp|Corporation|Inc|LLC|Ltd|Labs|Health|Bank|Financial|Systems|Technologies|Solutions))\b/g;
  for (const m of sealedText.matchAll(orgRe)) {
    if (m[1]) found.set(m[1], 'ORG');
  }

  const labeledPersonRe =
    /\b(?:Customer|Client|Reporter|From|Contact|Account|User|Signed[ \t]*by)[ \t]*:[ \t]*([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){1,2})\b/g;
  for (const m of sealedText.matchAll(labeledPersonRe)) {
    if (m[1]) found.set(m[1], 'PERSON');
  }

  const hostRe =
    /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|corp|local|prod|staging|svc|cluster))\b/gi;
  for (const m of sealedText.matchAll(hostRe)) {
    if (m[1]) found.set(m[1], 'HOST');
  }

  return Array.from(found.entries()).map(([value, category]) => ({
    value,
    category,
  }));
}
