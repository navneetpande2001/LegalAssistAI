import crypto from 'crypto';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type { BoundingRegion, DocType, DocumentChunk, DocumentPage } from '../src/shared/types';
import { extractUnclearPageWithVision, transcribeMediaWithGemini } from './gemini';
import { isGeminiConfigured } from './config';

export interface ExtractionResult {
  docType: DocType;
  pages: Array<{
    pageNumber: number;
    rawText: string;
    cleanedText: string;
    ocrUsed: boolean;
    ocrConfidence?: number;
    suppressedNoiseNotes: string[];
    reviewFlags: string[];
    coordinates: BoundingRegion[];
  }>;
  signatureVerified: boolean;
  hasUncertainFields: boolean;
}

const NOISE_LINE_PATTERNS = [
  /^(draft|confidential|privileged|do not distribute|watermark|internal copy|sample copy)(\s+(watermark|copy|only|draft))?(\s*[\/\-—|]\s*.*)?$/i,
  /^page\s+\d+\s*(of|\/)\s*\d+$/i,
  /^\/{2,}.*\/{2,}$/,
  /^_{6,}$/,
  /^[-=]{6,}$/,
];

function detectExceptionOrNegation(text: string): boolean {
  return /\b(provided that|unless|except|notwithstanding|subject to|shall not|not liable|without prejudice|never|no obligation|force majeure|however|nahi|nahin|siwaye)\b/i.test(
    text
  );
}

function detectUncertainTokens(text: string): string[] {
  const found: string[] = [];
  const bracketMatches = text.match(/\[REVIEW:[^\]]+\]|\[PRICE NOT STATED\]|\[UNVERIFIED[^\]]*\]/gi);
  if (bracketMatches) found.push(...bracketMatches);
  if (/\b(?:rs\.?|inr|₹)\s*_{2,}/i.test(text) || /price\s+(?:is\s+)?blank|amount\s+not\s+stated/i.test(text)) {
    found.push('[PRICE NOT STATED]');
  }
  return Array.from(new Set(found));
}

export function cleanNoisyText(rawText: string): {
  cleanedText: string;
  suppressedNoiseNotes: string[];
  reviewFlags: string[];
} {
  const suppressedNoiseNotes: string[] = [];
  const reviewFlags: string[] = [];
  const lineCounts = new Map<string, number>();

  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed.length >= 6 && trimmed.length <= 70) {
      lineCounts.set(trimmed.toLowerCase(), (lineCounts.get(trimmed.toLowerCase()) || 0) + 1);
    }
  }

  const kept: string[] = [];
  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      if (kept.length > 0 && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }

    // Suppress obvious watermark/fragment artifacts
    if (NOISE_LINE_PATTERNS.some((rx) => rx.test(line))) {
      suppressedNoiseNotes.push(`Suppressed noise line: "${line.slice(0, 60)}"`);
      continue;
    }

    // Suppress lines repeated >=3 times (e.g. running headers/footers)
    const freq = lineCounts.get(line.toLowerCase()) || 0;
    if (freq >= 3 && line.length <= 70) {
      if (!suppressedNoiseNotes.some((n) => n.includes(line.slice(0, 30)))) {
        suppressedNoiseNotes.push(`Suppressed repeated header/footer: "${line.slice(0, 60)}"`);
      }
      continue;
    }

    // Normalize blank price underscores explicitly without guessing
    let normalized = line;
    if (/\b(?:rs\.?|inr|₹)\s*_{2,}/i.test(normalized)) {
      normalized = normalized.replace(/\b(?:rs\.?|inr|₹)\s*_{2,}/gi, '[PRICE NOT STATED]');
      reviewFlags.push('Blank price field detected — never guessed or inferred.');
    }

    // Flag blank signature blocks honestly
    if (/signature[^:\n]*:\s*_{3,}/i.test(normalized) || /\(unsigned\)/i.test(normalized)) {
      reviewFlags.push('Signature block appears blank/unsigned — execution not verified.');
    }

    kept.push(normalized);
  }

  const cleanedText = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const uncertain = detectUncertainTokens(cleanedText);
  if (uncertain.some((u) => u.startsWith('[REVIEW:'))) {
    reviewFlags.push('Uncertain name or amount flagged for manual verification.');
  }

  // Flag potential garbled OCR quality
  const weirdChars = (rawText.match(/[¤§¶~`|\\]{2,}/g) || []).length;
  if (weirdChars > 2) {
    reviewFlags.push('Possible scan OCR artifacts detected — verify against original page.');
  }

  return {
    cleanedText: cleanedText || rawText.trim(),
    suppressedNoiseNotes: Array.from(new Set(suppressedNoiseNotes)),
    reviewFlags: Array.from(new Set(reviewFlags)),
  };
}

export function classifyDocumentType(title: string, sampleText: string, mimeType: string): DocType {
  const combined = `${title} ${sampleText.slice(0, 1500)}`.toLowerCase();
  if (mimeType.startsWith('audio/') || mimeType.startsWith('video/')) return 'Transcript';
  if (mimeType.includes('spreadsheet') || mimeType === 'text/csv') return 'Spreadsheet';
  if (/\b(agreement|master supply|lease deed|memorandum of understanding|mou|nda|clause \d|hereinafter|party of the first part)\b/.test(combined)) {
    return 'Agreement';
  }
  if (/\b(act,\s*\d{4}|section\s+\d+\s+[—-]|gazette|ordinance|rules,\s*\d{4}|indian contract act|constitution of india)\b/.test(combined)) {
    return 'Legislation';
  }
  if (/\b(hon'ble|coram:|supreme court of india|high court|petitioner|respondent|held that|judgment dated|scc|air \d{4})\b/.test(combined)) {
    return 'Judgment';
  }
  if (/\b(dear |sincerely|re:|subject:|letterhead|email|amendment letter)\b/.test(combined)) {
    return 'Correspondence';
  }
  if (/\b(web snapshot|sitemap|http:\/\/|https:\/\/)\b/.test(combined)) {
    return 'Web Snapshot';
  }
  return 'Case Record';
}

export async function extractDocumentContent(params: {
  buffer?: Buffer;
  pastedText?: string;
  title: string;
  fileName: string;
  mimeType: string;
  useGeminiVision?: boolean;
}): Promise<ExtractionResult> {
  const { buffer, pastedText, title, mimeType } = params;
  const pages: ExtractionResult['pages'] = [];

  if (pastedText && pastedText.trim().length > 0) {
    const cleaned = cleanNoisyText(pastedText);
    pages.push({
      pageNumber: 1,
      rawText: pastedText,
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
      reviewFlags: cleaned.reviewFlags,
      coordinates: [],
    });
  } else if (buffer && mimeType === 'application/pdf') {
    // Dynamic import avoids bundling issues with pdfjs worker in Node
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const uint8 = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({
      data: uint8,
      useSystemFonts: true,
      disableFontFace: true,
    });
    const pdf = await loadingTask.promise;

    for (let pageNum = 1; pageNum <= Math.min(pdf.numPages, 60); pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const lines: string[] = [];
      const coordinates: BoundingRegion[] = [];
      let currentY = -1;
      let lineBuf = '';

      for (const item of textContent.items) {
        if (!('str' in item) || !item.str) continue;
        const tx = item.transform || [1, 0, 0, 1, 0, 0];
        const y = tx[5];
        if (currentY !== -1 && Math.abs(y - currentY) > 6) {
          if (lineBuf.trim()) lines.push(lineBuf.trim());
          lineBuf = '';
        }
        currentY = y;
        lineBuf += (lineBuf ? ' ' : '') + item.str;

        if (coordinates.length < 40 && item.str.trim().length > 12) {
          coordinates.push({
            text: item.str.trim(),
            x: Math.max(0, Math.min(0.95, tx[4] / Math.max(1, viewport.width))),
            y: Math.max(0, Math.min(0.95, 1 - y / Math.max(1, viewport.height))),
            w: Math.max(0.05, Math.min(0.9, (item.width || 120) / Math.max(1, viewport.width))),
            h: 0.035,
          });
        }
      }
      if (lineBuf.trim()) lines.push(lineBuf.trim());

      const rawText = lines.join('\n').trim();
      const lowQuality = rawText.length < 40 || (rawText.match(/[]/g) || []).length > 3;
      const cleaned = cleanNoisyText(rawText || '[No selectable text layer detected on this scanned page.]');
      const reviewFlags = [...cleaned.reviewFlags];
      if (lowQuality) {
        reviewFlags.push(
          'Low native text density detected (likely a scanned PDF page). Verify against the original PDF page or enable Gemini Vision OCR.'
        );
      }

      pages.push({
        pageNumber: pageNum,
        rawText: rawText || '',
        cleanedText: cleaned.cleanedText,
        ocrUsed: lowQuality,
        ocrConfidence: lowQuality ? 0.35 : 0.96,
        suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
        reviewFlags,
        coordinates,
      });
    }
  } else if (
    buffer &&
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const res = await mammoth.extractRawText({ buffer });
    const cleaned = cleanNoisyText(res.value || '');
    pages.push({
      pageNumber: 1,
      rawText: res.value || '',
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
      reviewFlags: cleaned.reviewFlags,
      coordinates: [],
    });
  } else if (
    buffer &&
    (mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      mimeType === 'text/csv')
  ) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    workbook.SheetNames.slice(0, 10).forEach((sheetName, idx) => {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      const rawText = `Sheet: ${sheetName}\n${csv}`;
      const cleaned = cleanNoisyText(rawText);
      pages.push({
        pageNumber: idx + 1,
        rawText,
        cleanedText: cleaned.cleanedText,
        ocrUsed: false,
        suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
        reviewFlags: cleaned.reviewFlags,
        coordinates: [],
      });
    });
  } else if (buffer && mimeType.startsWith('image/')) {
    if (params.useGeminiVision !== false && isGeminiConfigured()) {
      const ocr = await extractUnclearPageWithVision(buffer.toString('base64'), mimeType, 1);
      pages.push({
        pageNumber: 1,
        rawText: ocr.cleanedText,
        cleanedText: ocr.cleanedText,
        ocrUsed: true,
        ocrConfidence: 0.85,
        suppressedNoiseNotes: ocr.suppressedNoiseNotes,
        reviewFlags: ocr.reviewFlags,
        coordinates: [],
      });
    } else {
      pages.push({
        pageNumber: 1,
        rawText: '[Scanned image stored privately. Connect GEMINI_API_KEY in Settings > Secrets to run vision OCR transcription, or paste/edit the corrected text below.]',
        cleanedText:
          '[Scanned image stored privately. Vision OCR unavailable until GEMINI_API_KEY is connected. Manual text correction is available in the Source Viewer.]',
        ocrUsed: false,
        ocrConfidence: 0,
        suppressedNoiseNotes: [],
        reviewFlags: ['Image requires OCR via Gemini Vision or manual text entry before reliable citation matching.'],
        coordinates: [],
      });
    }
  } else if (buffer && (mimeType.startsWith('audio/') || mimeType.startsWith('video/'))) {
    if (isGeminiConfigured()) {
      const transcript = await transcribeMediaWithGemini(buffer.toString('base64'), mimeType);
      const cleaned = cleanNoisyText(transcript);
      pages.push({
        pageNumber: 1,
        rawText: transcript,
        cleanedText: cleaned.cleanedText,
        ocrUsed: true,
        ocrConfidence: 0.88,
        suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
        reviewFlags: cleaned.reviewFlags,
        coordinates: [],
      });
    } else {
      pages.push({
        pageNumber: 1,
        rawText: '[Media file stored privately. Connect GEMINI_API_KEY to transcribe audio/video with timestamps via Gemini 3.5 Transcribe.]',
        cleanedText:
          '[Media transcription pending: GEMINI_API_KEY is not connected. Once configured, reprocess this source to generate a timestamped transcript.]',
        ocrUsed: false,
        suppressedNoiseNotes: [],
        reviewFlags: ['Audio/video transcription unavailable until Gemini is connected.'],
        coordinates: [],
      });
    }
  } else if (buffer) {
    const rawText = buffer.toString('utf8');
    const cleaned = cleanNoisyText(rawText);
    pages.push({
      pageNumber: 1,
      rawText,
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
      reviewFlags: cleaned.reviewFlags,
      coordinates: [],
    });
  }

  if (pages.length === 0) {
    pages.push({
      pageNumber: 1,
      rawText: '',
      cleanedText: '',
      ocrUsed: false,
      suppressedNoiseNotes: [],
      reviewFlags: ['Empty content extracted from document.'],
      coordinates: [],
    });
  }

  const allCleaned = pages.map((p) => p.cleanedText).join('\n\n');
  const docType = classifyDocumentType(title, allCleaned, mimeType);
  const signatureVerified =
    /\b(digitally signed|executed by both parties|duly signed and sealed)\b/i.test(allCleaned) &&
    !/unsigned|blank|unverified|no signature/i.test(allCleaned);
  const hasUncertainFields = pages.some((p) => p.reviewFlags.length > 0);

  return {
    docType,
    pages,
    signatureVerified,
    hasUncertainFields,
  };
}

export function chunkDocumentPages(params: {
  documentId: string;
  caseId: string;
  versionNumber: number;
  docType: DocType;
  jurisdiction: string;
  documentDate?: string;
  pages: DocumentPage[];
}): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  const docShort = params.documentId.slice(-6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');

  for (const page of params.pages) {
    const text = page.cleanedText.trim();
    if (!text) continue;

    // Split along legal clause boundaries or double newlines while keeping provisos attached
    const paragraphs = text
      .split(/\n{2,}|(?=\n(?:Clause|Section|Article|Para|Schedule|Annexure)\s+[\dA-Z.]+)/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    let bufferText = '';
    let chunkIndex = 1;
    let searchCursor = 0;

    const flush = () => {
      if (!bufferText.trim()) return;
      const clauseMatch = bufferText.match(/^(Clause|Section|Article|Para|Annexure)\s+[\w.()–-]+/i);
      const tsMatch = bufferText.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
      const charStart = page.cleanedText.indexOf(bufferText.slice(0, 35), searchCursor);
      const effectiveStart = charStart >= 0 ? charStart : searchCursor;
      searchCursor = Math.min(page.cleanedText.length, effectiveStart + Math.floor(bufferText.length * 0.7));

      chunks.push({
        id: crypto.randomUUID(),
        evidenceId: `EV-${docShort}-P${page.pageNumber}-C${chunkIndex}`,
        documentId: params.documentId,
        caseId: params.caseId,
        versionNumber: params.versionNumber,
        pageNumber: page.pageNumber,
        clauseRef: clauseMatch?.[0] || tsMatch?.[1],
        sectionHeading: bufferText.split('\n')[0].slice(0, 80),
        timestampStart: tsMatch?.[1],
        charStart: effectiveStart,
        charEnd: effectiveStart + bufferText.length,
        rawExcerpt: bufferText,
        cleanedText: bufferText,
        documentDate: params.documentDate,
        jurisdiction: params.jurisdiction,
        docType: params.docType,
        hasExceptionOrNegation: detectExceptionOrNegation(bufferText),
        uncertainTokens: detectUncertainTokens(bufferText),
      });
      chunkIndex++;
      bufferText = '';
    };

    for (const para of paragraphs) {
      // Keep provisos / exceptions glued to the previous paragraph
      const startsWithProviso = /^(provided that|except|unless|subject to|note:)/i.test(para);
      if (bufferText && !startsWithProviso && bufferText.length + para.length > 1050) {
        flush();
      }
      bufferText = bufferText ? `${bufferText}\n${para}` : para;
      if (bufferText.length > 1400) flush();
    }
    flush();
  }

  return chunks;
}
