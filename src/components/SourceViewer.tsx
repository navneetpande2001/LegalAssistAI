import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Save,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  CitationViewerTarget,
  DocumentPage,
  DocumentVersion,
  LegalDocument,
} from '../shared/types';

interface SourceViewerProps {
  target: CitationViewerTarget | null;
  onClose: () => void;
  onDocumentUpdated?: () => void;
}

function renderHighlightedText(text: string, quote?: string) {
  if (!quote || quote.trim().length < 6) {
    return <span>{text}</span>;
  }
  const needle = quote.trim().slice(0, 120).toLowerCase();
  const lower = text.toLowerCase();
  let idx = lower.indexOf(needle);
  let len = needle.length;
  if (idx === -1) {
    const shorter = needle.slice(0, 38);
    idx = lower.indexOf(shorter);
    len = shorter.length;
  }
  if (idx === -1) {
    return <span>{text}</span>;
  }
  return (
    <>
      <span>{text.slice(0, idx)}</span>
      <mark className="citation-mark font-medium">{text.slice(idx, idx + len)}</mark>
      <span>{text.slice(idx + len)}</span>
    </>
  );
}

export function SourceViewer({ target, onClose, onDocumentUpdated }: SourceViewerProps) {
  const [doc, setDoc] = useState<LegalDocument | null>(null);
  const [pages, setPages] = useState<DocumentPage[]>([]);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [viewMode, setViewMode] = useState<'cleaned' | 'raw' | 'pdf'>('cleaned');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [pdfNotice, setPdfNotice] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setEditing(false);
    setPdfNotice('');

    apiFetch<{
      document: LegalDocument;
      pages: DocumentPage[];
      versions: DocumentVersion[];
      signedDownloadUrl: string | null;
    }>(`/api/documents/${target.documentId}/pages`)
      .then((res) => {
        if (cancelled) return;
        setDoc(res.document);
        setPages(res.pages);
        setVersions(res.versions);
        setSignedUrl(res.signedDownloadUrl);
        const requested = res.pages.some((p) => p.pageNumber === target.pageNumber)
          ? target.pageNumber
          : res.pages[0]?.pageNumber || 1;
        setActivePage(requested);
        if (res.signedDownloadUrl && res.document.mimeType === 'application/pdf') {
          setViewMode('pdf');
        } else {
          setViewMode('cleaned');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load source.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target]);

  // Render real PDF page via PDF.js when binary PDF exists
  useEffect(() => {
    if (viewMode !== 'pdf' || !signedUrl || doc?.mimeType !== 'application/pdf') return;
    let cancelled = false;

    async function renderPdf() {
      try {
        setPdfNotice('');
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjs.version}/pdf.worker.min.mjs`;
        const loadingTask = pdfjs.getDocument({
          url: signedUrl!,
          withCredentials: true,
        });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        const page = await pdf.getPage(Math.min(activePage, pdf.numPages));
        const viewport = page.getViewport({ scale: 1.15 });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      } catch {
        if (!cancelled) {
          setPdfNotice('PDF canvas preview unavailable in this browser session. Showing extracted text with exact passage highlight.');
          setViewMode('cleaned');
        }
      }
    }

    renderPdf();
    return () => {
      cancelled = true;
    };
  }, [viewMode, signedUrl, activePage, doc?.mimeType]);

  if (!target) return null;

  const pageObj = pages.find((p) => p.pageNumber === activePage) || pages[0];
  const canGoPrev = activePage > 1;
  const canGoNext = pages.length > 0 && activePage < pages[pages.length - 1].pageNumber;

  async function saveCorrection() {
    if (!doc || !pageObj || !editDraft.trim()) return;
    setSavingEdit(true);
    setError('');
    try {
      const res = await apiFetch<{ document: LegalDocument; pages: DocumentPage[] }>(
        `/api/documents/${doc.id}/pages/${pageObj.pageNumber}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            correctedText: editDraft,
            changeNote: `Manual verification edit on page ${pageObj.pageNumber}`,
          }),
        }
      );
      setDoc(res.document);
      setPages(res.pages);
      setEditing(false);
      onDocumentUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save text correction.');
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <aside
      aria-label="Source evidence viewer"
      className="h-full flex flex-col bg-white border-l border-[#DDE2DF] w-full lg:w-[430px] shrink-0"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#DDE2DF] flex items-start justify-between gap-3 bg-[#F6F7F6]">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#55635B] truncate">
            {target.evidenceId ? `Evidence ${target.evidenceId}` : 'Source Inspector'}
            {doc ? ` · v${doc.versionNumber}` : ''}
          </p>
          <h3 className="text-sm font-semibold text-[#14241B] truncate mt-0.5">
            {doc?.title || target.documentTitle}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source viewer"
          className="p-1.5 rounded-md text-[#55635B] hover:text-[#14241B] hover:bg-[#E7ECE9] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Toolbar */}
      <div className="px-4 py-2.5 border-b border-[#DDE2DF] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 p-0.5 bg-[#F6F7F6] rounded-md">
          {signedUrl && doc?.mimeType === 'application/pdf' && (
            <button
              type="button"
              onClick={() => setViewMode('pdf')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'pdf' ? 'bg-white text-[#14241B] border border-[#DDE2DF]' : 'text-[#55635B]'
              }`}
            >
              PDF Page
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewMode('cleaned')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'cleaned' ? 'bg-white text-[#14241B] border border-[#DDE2DF]' : 'text-[#55635B]'
            }`}
          >
            Cleaned
          </button>
          <button
            type="button"
            onClick={() => setViewMode('raw')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'raw' ? 'bg-white text-[#14241B] border border-[#DDE2DF]' : 'text-[#55635B]'
            }`}
          >
            Raw OCR
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {signedUrl && (
            <a
              href={signedUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1C3D2B] hover:bg-[#EDF3EF] rounded transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>File</span>
            </a>
          )}
          {pageObj && !editing && (
            <button
              type="button"
              onClick={() => {
                setEditDraft(pageObj.cleanedText);
                setEditing(true);
                setViewMode('cleaned');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1C3D2B] hover:bg-[#EDF3EF] rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Correct</span>
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto workspace-scroll p-4 space-y-4">
        {loading && <p className="text-xs text-[#55635B]">Loading source page…</p>}
        {error && (
          <div className="p-3 rounded-lg bg-[#FBEAEA] border border-[#E7B5B5] text-xs text-[#7D1D1E]">
            {error}
          </div>
        )}
        {pdfNotice && (
          <div className="p-2.5 rounded-lg bg-[#FEF5E1] border border-[#E5CD84] text-xs text-[#5A4104]">
            {pdfNotice}
          </div>
        )}

        {/* Metadata bar */}
        {doc && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#55635B]">
            <span>{doc.docType}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Page {activePage} of {doc.pageCount || pages.length}</span>
            {target.clauseRef && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#1C3D2B]">{target.clauseRef}</span>
              </>
            )}
            {target.timestampStart && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono text-[#1C3D2B]">
                  <Clock className="w-3 h-3" />
                  {target.timestampStart}
                </span>
              </>
            )}
          </div>
        )}

        {/* Precision & external web link notice */}
        {target.sourceUrl && (
          <a
            href={target.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#EDF3EF] text-xs text-[#1C3D2B] hover:bg-[#E0EBE4] transition-colors"
          >
            <span className="truncate">Snapshot URL: {target.sourceUrl}</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
        )}

        {!target.precisionAvailable && (
          <div className="px-3 py-2 rounded-lg bg-[#F6F7F6] border border-[#DDE2DF] text-[11px] text-[#55635B]">
            Exact bounding-box coordinates are unavailable for this source format. Showing the
            highlighted passage excerpt directly in page text.
          </div>
        )}

        {/* Review flags & uncertainty warnings */}
        {((pageObj?.reviewFlags?.length || 0) > 0 || target.uncertainty) && (
          <div className="p-3 rounded-lg bg-[#FEF5E1] border border-[#E5CD84] space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5A4104]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Flagged for review</span>
            </div>
            {target.uncertainty && <p className="text-xs text-[#5A4104]">{target.uncertainty}</p>}
            {pageObj?.reviewFlags?.map((flag, i) => (
              <p key={i} className="text-xs text-[#5A4104]">
                • {flag}
              </p>
            ))}
          </div>
        )}

        {/* Supporting quote summary card */}
        {target.quote && (
          <div className="p-3 rounded-lg bg-[#FBF4DE] border border-[#E5CD84]">
            <p className="text-[11px] font-semibold text-[#5A4104] mb-1">Cited supporting passage</p>
            <p className="text-xs leading-relaxed text-[#14241B] whitespace-pre-wrap">
              &ldquo;{target.quote}&rdquo;
            </p>
          </div>
        )}

        {/* Main PDF Canvas or Text View */}
        {viewMode === 'pdf' && signedUrl && doc?.mimeType === 'application/pdf' ? (
          <div className="relative border border-[#DDE2DF] rounded-lg overflow-auto bg-[#EEF1EE]">
            <canvas ref={canvasRef} className="block max-w-full h-auto" />
            {(pageObj?.coordinates || []).slice(0, 6).map((c, idx) => (
              <div
                key={idx}
                title={c.text}
                className="absolute pointer-events-none border border-[#C89B24] bg-[#D9AD31]/25"
                style={{
                  left: `${c.x * 100}%`,
                  top: `${c.y * 100}%`,
                  width: `${c.w * 100}%`,
                  height: `${Math.max(2.5, c.h * 100)}%`,
                }}
              />
            ))}
          </div>
        ) : editing && pageObj ? (
          <div className="space-y-2.5">
            <label htmlFor="ocr-edit" className="block text-xs font-medium text-[#283C31]">
              Correct extracted text (saves as a new document version &amp; re-indexes citations)
            </label>
            <textarea
              id="ocr-edit"
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={14}
              className="w-full p-3 text-xs leading-relaxed font-mono rounded-lg border border-[#C3CCC6] text-[#14241B] bg-white focus:border-[#C89B24] focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3 py-1.5 text-xs font-medium text-[#55635B] hover:bg-[#F6F7F6] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveCorrection}
                disabled={savingEdit}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#1C3D2B] text-white rounded-md hover:bg-[#142E20] cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingEdit ? 'Saving…' : 'Save new version'}</span>
              </button>
            </div>
          </div>
        ) : pageObj ? (
          <div className="border border-[#DDE2DF] rounded-lg p-4 bg-white">
            <div className="flex items-center justify-between text-[11px] text-[#55635B] mb-2.5 pb-2 border-b border-[#EEF1EE]">
              <span className="inline-flex items-center gap-1 font-medium">
                <FileText className="w-3.5 h-3.5" />
                {viewMode === 'raw' ? 'Original Uncleaned OCR / Raw Layer' : 'Cleaned Readable Text'}
              </span>
              {pageObj.ocrUsed && (
                <span className="tabular-nums">
                  Scan OCR{pageObj.ocrConfidence ? ` · ${Math.round(pageObj.ocrConfidence * 100)}% conf.` : ''}
                </span>
              )}
            </div>
            <div className="text-xs leading-6 text-[#14241B] whitespace-pre-wrap break-words font-sans">
              {renderHighlightedText(
                viewMode === 'raw' ? pageObj.rawText : pageObj.cleanedText,
                target.quote
              )}
            </div>
          </div>
        ) : null}

        {/* Suppressed OCR Noise Transparency */}
        {pageObj && pageObj.suppressedNoiseNotes.length > 0 && (
          <div className="p-3 rounded-lg bg-[#F6F7F6] border border-[#DDE2DF] space-y-1">
            <p className="text-[11px] font-semibold text-[#283C31]">
              Noise suppressed from answers ({pageObj.suppressedNoiseNotes.length})
            </p>
            {pageObj.suppressedNoiseNotes.map((n, i) => (
              <p key={i} className="text-[11px] text-[#55635B]">
                • {n}
              </p>
            ))}
          </div>
        )}

        {/* Version History */}
        {versions.length > 0 && (
          <div className="pt-2 border-t border-[#EEF1EE]">
            <p className="text-[11px] font-semibold text-[#283C31] mb-1.5">Version history</p>
            <div className="space-y-1.5">
              {versions.slice(0, 5).map((v) => (
                <div key={v.id} className="flex items-center justify-between text-[11px] text-[#55635B]">
                  <span className="truncate">
                    v{v.versionNumber} · {v.changeNote}
                  </span>
                  <span className="tabular-nums shrink-0 ml-2">{v.createdAt.slice(0, 10)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Page Navigation Footer */}
      {pages.length > 1 && (
        <div className="px-4 py-2.5 border-t border-[#DDE2DF] bg-[#F6F7F6] flex items-center justify-between">
          <button
            type="button"
            disabled={!canGoPrev}
            onClick={() => setActivePage((p) => Math.max(1, p - 1))}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#14241B] rounded hover:bg-[#E7ECE9] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Previous
          </button>
          <span className="text-xs text-[#55635B] tabular-nums">
            Page {activePage} / {pages[pages.length - 1]?.pageNumber}
          </span>
          <button
            type="button"
            disabled={!canGoNext}
            onClick={() => setActivePage((p) => p + 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#14241B] rounded hover:bg-[#E7ECE9] disabled:opacity-40 cursor-pointer"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </aside>
  );
}
