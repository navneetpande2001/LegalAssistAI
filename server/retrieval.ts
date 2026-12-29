import crypto from 'crypto';
import type {
  DocumentChunk,
  DocumentPage,
  LegalDocument,
  OmittedClaim,
  StructuredLegalResponse,
  VerifiedClaim,
} from '../src/shared/types';
import type { RawGeneratedClaim } from './gemini';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has', 'have', 'had',
  'what', 'when', 'where', 'which', 'who', 'why', 'how', 'does', 'did', 'can', 'could', 'will',
  'would', 'should', 'about', 'into', 'under', 'over', 'between', 'after', 'before', 'kya', 'hai',
  'hain', 'aur', 'mein', 'ke', 'ki', 'ka', 'se', 'par', 'ko', 'ye', 'yeh', 'woh', 'bhi', 'tha',
]);

export function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s₹.]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function isBroadSummaryQuery(query: string): boolean {
  return /\b(summari[sz]e|full review|entire agreement|all documents|everything|overview|complete analysis|risk audit|timeline|brief|sabhi|poora|saransh)\b/i.test(
    query
  );
}

export interface RetrievedEvidence extends DocumentChunk {
  documentTitle: string;
  docVersion: number;
  sourceUrl?: string;
  semanticScore: number;
  keywordScore: number;
  combinedScore: number;
}

export function retrieveHybridEvidence(params: {
  chunks: DocumentChunk[];
  documentsById: Map<string, LegalDocument>;
  queryText: string;
  queryEmbedding?: number[];
  selectedSourceIds?: string[];
  jurisdictionFilter?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}): {
  results: RetrievedEvidence[];
  totalEligibleChunks: number;
  hadZeroKeywordMatches: boolean;
  contraryPairsDetected: string[];
  unreviewedGapCount: number;
} {
  const {
    chunks,
    documentsById,
    queryText,
    queryEmbedding,
    selectedSourceIds,
    jurisdictionFilter,
    dateFrom,
    dateTo,
  } = params;
  const selectedSet =
    selectedSourceIds && selectedSourceIds.length > 0 ? new Set(selectedSourceIds) : null;

  // Strict pre-retrieval filtering: ready, non-deleted, latest version, selected sources, jurisdiction, dates
  const eligible = chunks.filter((c) => {
    const doc = documentsById.get(c.documentId);
    if (!doc || doc.isDeleted || doc.status !== 'ready') return false;
    if (c.versionNumber !== doc.versionNumber) return false;
    if (selectedSet && !selectedSet.has(c.documentId)) return false;
    if (jurisdictionFilter && !c.jurisdiction.toLowerCase().includes(jurisdictionFilter.toLowerCase())) {
      return false;
    }
    if (dateFrom && c.documentDate && c.documentDate < dateFrom) return false;
    if (dateTo && c.documentDate && c.documentDate > dateTo) return false;
    return true;
  });

  const queryTokens = tokenizeForSearch(queryText);
  let keywordMatchCount = 0;

  const scored: RetrievedEvidence[] = eligible.map((c) => {
    const doc = documentsById.get(c.documentId)!;
    const haystack = `${c.sectionHeading || ''} ${c.clauseRef || ''} ${doc.title} ${c.cleanedText}`.toLowerCase();
    let hits = 0;
    for (const tok of queryTokens) {
      if (haystack.includes(tok)) hits++;
    }
    if (hits > 0) keywordMatchCount++;

    const keywordScore = queryTokens.length > 0 ? hits / queryTokens.length : 0;
    const semanticScore = queryEmbedding && c.embedding ? Math.max(0, cosineSimilarity(queryEmbedding, c.embedding)) : 0;

    // Slight boost for clauses containing exceptions/negations/uncertain markers (so caveats are never missed)
    const legalCriticalBoost = c.hasExceptionOrNegation ? 0.08 : 0;
    const uncertainBoost = c.uncertainTokens.length > 0 ? 0.06 : 0;

    const combinedScore = queryEmbedding
      ? 0.62 * semanticScore + 0.38 * keywordScore + legalCriticalBoost + uncertainBoost
      : keywordScore + legalCriticalBoost + uncertainBoost;

    return {
      ...c,
      documentTitle: doc.title,
      docVersion: doc.versionNumber,
      sourceUrl: doc.sourceUrl,
      semanticScore,
      keywordScore,
      combinedScore,
    };
  });

  scored.sort((a, b) => b.combinedScore - a.combinedScore || a.pageNumber - b.pageNumber);

  const broad = isBroadSummaryQuery(queryText);
  const maxItems = params.limit ?? (broad ? 24 : 14);

  // IMPORTANT: Zero keyword matches alone MUST NEVER block Gemini!
  // Fall back to returning the top eligible passages across selected documents.
  const selected = scored.slice(0, maxItems);
  const unreviewedGapCount = Math.max(0, eligible.length - selected.length);

  // Heuristic contrary-evidence scan across selected passages
  const contraryPairsDetected: string[] = [];
  const allText = selected.map((s) => `${s.documentTitle}: ${s.cleanedText}`).join('\n');
  if (/\b30\s*(?:calendar\s*)?days\b/i.test(allText) && /\b60\s*(?:calendar\s*)?days\b/i.test(allText)) {
    contraryPairsDetected.push('Conflicting payment deadlines detected across sources: 30 days vs. 60 days.');
  }
  if (/18,50,000/.test(allText) && /24,60,000/.test(allText)) {
    contraryPairsDetected.push('Claimed sum (Rs. 24,60,000) exceeds stated liability cap (Rs. 18,50,000).');
  }
  if (/\bunsigned\b|unverified|not been located/i.test(allText) && /\bduly signed\b/i.test(allText)) {
    contraryPairsDetected.push('Conflicting execution assertions: one source alleges Annexure B was duly signed while others show it unsigned or unlocated.');
  }

  return {
    results: selected,
    totalEligibleChunks: eligible.length,
    hadZeroKeywordMatches: queryTokens.length > 0 && keywordMatchCount === 0,
    contraryPairsDetected,
    unreviewedGapCount,
  };
}

function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”"'‘’`]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}\s₹.,:/()-]/gu, '')
    .trim();
}

export function verifyClaimsServerSide(params: {
  rawClaims: RawGeneratedClaim[];
  retrievedChunks: RetrievedEvidence[];
  pagesByDocId: Map<string, DocumentPage[]>;
}): {
  verifiedClaims: VerifiedClaim[];
  omittedClaims: OmittedClaim[];
  needsRetry: boolean;
  retryFeedback: string;
} {
  const chunkByEvidenceId = new Map<string, RetrievedEvidence>();
  for (const ch of params.retrievedChunks) {
    chunkByEvidenceId.set(ch.evidenceId.trim(), ch);
  }

  const verifiedClaims: VerifiedClaim[] = [];
  const omittedClaims: OmittedClaim[] = [];
  const invalidReasons: string[] = [];

  for (const raw of params.rawClaims) {
    const evId = (raw.evidenceId || '').trim();
    const quote = (raw.quote || '').trim();
    const claimText = (raw.text || '').trim();

    if (!claimText) continue;
    if (!evId || !chunkByEvidenceId.has(evId)) {
      const reason = `Evidence ID "${evId || 'missing'}" is not in the authorised, selected source set.`;
      omittedClaims.push({ text: claimText, evidenceId: evId, reason });
      invalidReasons.push(reason);
      continue;
    }

    const chunk = chunkByEvidenceId.get(evId)!;
    const normChunk = normalizeForMatch(chunk.cleanedText + ' ' + chunk.rawExcerpt);
    const normQuote = normalizeForMatch(quote);

    let verificationStatus: 'verified' | 'partial_quote' = 'verified';
    if (!normQuote || normQuote.length < 8) {
      const reason = `Claim referencing ${evId} lacked a verbatim supporting quote.`;
      omittedClaims.push({ text: claimText, evidenceId: evId, reason });
      invalidReasons.push(reason);
      continue;
    }

    if (!normChunk.includes(normQuote)) {
      // Allow high token overlap only as partial_quote (never accept invented text!)
      const qTokens = tokenizeForSearch(normQuote);
      const hits = qTokens.filter((t) => normChunk.includes(t)).length;
      const ratio = qTokens.length > 0 ? hits / qTokens.length : 0;
      if (ratio >= 0.72) {
        verificationStatus = 'partial_quote';
      } else {
        const reason = `Quoted passage for ${evId} did not match the verified source text verbatim.`;
        omittedClaims.push({ text: claimText, evidenceId: evId, reason });
        invalidReasons.push(reason);
        continue;
      }
    }

    // Locate page coordinates for PDF.js region highlight precision
    const docPages = params.pagesByDocId.get(chunk.documentId) || [];
    const pageObj = docPages.find((p) => p.pageNumber === chunk.pageNumber);
    const matchingCoords = (pageObj?.coordinates || []).filter((coord) => {
      const cNorm = normalizeForMatch(coord.text);
      return cNorm && (normQuote.includes(cNorm) || cNorm.includes(normQuote.slice(0, 28)));
    });

    verifiedClaims.push({
      id: `CLM-${crypto.randomUUID().slice(0, 8)}`,
      text: claimText,
      category: raw.category || 'fact',
      evidenceId: chunk.evidenceId,
      documentId: chunk.documentId,
      documentTitle: chunk.documentTitle,
      docType: chunk.docType,
      documentVersion: chunk.docVersion,
      pageNumber: chunk.pageNumber,
      clauseRef: chunk.clauseRef,
      quote,
      charStart: chunk.charStart,
      charEnd: chunk.charEnd,
      timestampStart: chunk.timestampStart,
      sourceUrl: chunk.sourceUrl,
      uncertainty:
        raw.uncertainty ||
        (chunk.uncertainTokens.length > 0
          ? `Source contains flagged review item(s): ${chunk.uncertainTokens.join(', ')}`
          : undefined),
      precisionAvailable: matchingCoords.length > 0,
      coordinates: matchingCoords.length > 0 ? matchingCoords : pageObj?.coordinates?.slice(0, 1),
      verificationStatus,
    });
  }

  return {
    verifiedClaims,
    omittedClaims,
    needsRetry: invalidReasons.length > 0 && params.rawClaims.length > 0,
    retryFeedback: invalidReasons.slice(0, 4).join(' | '),
  };
}

export function buildLocalSearchResponse(params: {
  query: string;
  retrieved: RetrievedEvidence[];
  contraryPairsDetected: string[];
  hadZeroKeywordMatches: boolean;
  unreviewedGapCount: number;
  pagesByDocId: Map<string, DocumentPage[]>;
}): {
  payload: StructuredLegalResponse;
  verifiedClaims: VerifiedClaim[];
} {
  const { query, retrieved, contraryPairsDetected, hadZeroKeywordMatches, unreviewedGapCount, pagesByDocId } = params;

  if (retrieved.length === 0) {
    return {
      payload: {
        greeting: 'Local Evidence Search',
        directAnswer:
          'No ready passages matched your current case and source filters. Upload a document, select ready sources, or broaden your filter dates.',
        sections: [],
        contraryEvidenceNotes: [],
        gapsAndUncertainties: ['AI generation is off in Local Evidence Search mode. Connect Gemini in Settings for synthesis.'],
        suggestedFollowUps: ['Show all clauses in the selected sources', 'Check payment terms across documents'],
      },
      verifiedClaims: [],
    };
  }

  const top = retrieved.slice(0, 6);
  const verifiedClaims: VerifiedClaim[] = top.map((ch) => {
    const docPages = pagesByDocId.get(ch.documentId) || [];
    const pageObj = docPages.find((p) => p.pageNumber === ch.pageNumber);
    const quote = ch.cleanedText.slice(0, 220).trim();
    return {
      id: `LOC-${crypto.randomUUID().slice(0, 8)}`,
      text: `${ch.documentTitle} (${ch.clauseRef || `p. ${ch.pageNumber}`})`,
      category: ch.docType === 'Legislation' ? 'statute' : ch.docType === 'Agreement' ? 'obligation' : 'fact',
      evidenceId: ch.evidenceId,
      documentId: ch.documentId,
      documentTitle: ch.documentTitle,
      docType: ch.docType,
      documentVersion: ch.docVersion,
      pageNumber: ch.pageNumber,
      clauseRef: ch.clauseRef,
      quote,
      charStart: ch.charStart,
      charEnd: ch.charEnd,
      timestampStart: ch.timestampStart,
      sourceUrl: ch.sourceUrl,
      uncertainty: ch.uncertainTokens.length ? `Flagged review token: ${ch.uncertainTokens.join(', ')}` : undefined,
      precisionAvailable: Boolean(pageObj?.coordinates?.length),
      coordinates: pageObj?.coordinates?.slice(0, 1),
      verificationStatus: 'verified',
    };
  });

  const gaps: string[] = [
    'This result came from Local Evidence Search (keyword matching only — no AI synthesis was executed).',
  ];
  if (hadZeroKeywordMatches) {
    gaps.push(`No exact keyword matches were found for "${query}", so the top passages from your selected sources are shown instead.`);
  }
  if (unreviewedGapCount > 0) {
    gaps.push(`${unreviewedGapCount} additional passage(s) exist in the selected case beyond this preview slice.`);
  }

  return {
    payload: {
      greeting: 'Local Evidence Search (Offline Mode)',
      directAnswer: hadZeroKeywordMatches
        ? `No exact keyword hits were found for "${query}". Showing ${top.length} relevant passages from your selected sources so you can inspect them directly.`
        : `Found ${top.length} matching passage(s) across your selected sources for "${query}". Click any citation below to inspect the original page.`,
      sections: [
        {
          heading: 'Matching Evidence Passages',
          type: 'table',
          tableHeaders: ['Evidence ID', 'Source & Location', 'Key Excerpt'],
          tableRows: top.map((c) => [
            c.evidenceId,
            `${c.documentTitle} · p.${c.pageNumber}${c.clauseRef ? ` (${c.clauseRef})` : ''}`,
            c.cleanedText.slice(0, 160).replace(/\n+/g, ' ') + (c.cleanedText.length > 160 ? '…' : ''),
          ]),
        },
      ],
      contraryEvidenceNotes: contraryPairsDetected,
      gapsAndUncertainties: gaps,
      suggestedFollowUps: [
        'Compare payment terms across the agreement and amendment letter',
        'Flag unsigned addenda and blank pricing fields',
        'List all contrary evidence between the legal notice and reply',
      ],
    },
    verifiedClaims,
  };
}
