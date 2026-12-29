import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  CitationViewerTarget,
  DocCollection,
  IngestionJob,
  LegalCase,
  LegalDocument,
} from '../shared/types';

interface KnowledgeBaseViewProps {
  activeCase: LegalCase;
  documents: LegalDocument[];
  collections: DocCollection[];
  jobs: IngestionJob[];
  selectedSourceIds: string[];
  onToggleSelectedSource: (docId: string) => void;
  onRefresh: () => Promise<void>;
  onPreview: (target: CitationViewerTarget) => void;
}

const STATUS_DISPLAY: Record<LegalDocument['status'], string> = {
  uploaded: 'Queued',
  extracting: 'Extracting text',
  ocr_review: 'Checking scan quality',
  chunking: 'Splitting clauses',
  embedding: 'Indexing evidence',
  ready: 'Ready',
  failed: 'Failed',
  disabled: 'Disabled',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function KnowledgeBaseView({
  activeCase,
  documents,
  collections,
  jobs,
  selectedSourceIds,
  onToggleSelectedSource,
  onRefresh,
  onPreview,
}: KnowledgeBaseViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeCollection, setActiveCollection] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteTags, setPasteTags] = useState('');
  const [newColName, setNewColName] = useState('');
  const [showNewCol, setShowNewCol] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredDocs = documents.filter((d) => {
    if (d.isDeleted) return false;
    if (activeCollection !== 'all' && d.collectionId !== activeCollection) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        d.title.toLowerCase().includes(q) ||
        d.docType.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return true;
  });

  async function uploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError('');
    setNotice('');

    try {
      const warnings: string[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        if (activeCollection !== 'all') fd.append('collectionId', activeCollection);
        const res = await apiFetch<{ duplicateWarning?: string }>(
          `/api/cases/${activeCase.id}/documents/upload`,
          { method: 'POST', body: fd }
        );
        if (res.duplicateWarning) warnings.push(res.duplicateWarning);
      }
      setNotice(
        warnings.length > 0
          ? `Uploaded & processed. ${warnings.join(' ')}`
          : `Uploaded and indexed ${files.length} source(s).`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handlePasteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pasteTitle.trim() || !pasteText.trim()) return;
    setUploading(true);
    setError('');
    try {
      await apiFetch(`/api/cases/${activeCase.id}/documents/paste`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle,
          text: pasteText,
          collectionId: activeCollection !== 'all' ? activeCollection : undefined,
          tags: pasteTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      });
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setShowPaste(false);
      setNotice('Pasted source saved, cleaned, and indexed.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save pasted text.');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateCollection(e: React.FormEvent) {
    e.preventDefault();
    if (!newColName.trim()) return;
    try {
      await apiFetch(`/api/cases/${activeCase.id}/collections`, {
        method: 'POST',
        body: JSON.stringify({ name: newColName.trim() }),
      });
      setNewColName('');
      setShowNewCol(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create collection.');
    }
  }

  async function handleReprocess(docId: string) {
    setError('');
    try {
      await apiFetch(`/api/documents/${docId}/reprocess`, { method: 'POST' });
      setNotice('Document reprocessed and re-indexed.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reprocess document.');
    }
  }

  async function handleDelete(docId: string) {
    setDeletingId(docId);
    setError('');
    try {
      await apiFetch(`/api/documents/${docId}`, { method: 'DELETE' });
      setNotice('Source disabled immediately and derived chunks purged.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete document.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="h-full overflow-y-auto workspace-scroll px-4 lg:px-8 py-6 space-y-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#14241B]">Knowledge Base</h1>
            <p className="mt-1 text-xs text-[#55635B]">
              Private case repository for {activeCase.title}. Ready status appears only after indexing finishes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewCol((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#C3CCC6] bg-white text-[#14241B] hover:border-[#C89B24] cursor-pointer whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Collection
            </button>
            <button
              type="button"
              onClick={() => setShowPaste((v) => !v)}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#1C3D2B] text-white hover:bg-[#142E20] cursor-pointer whitespace-nowrap"
            >
              Paste Text Source
            </button>
          </div>
        </div>

        {/* Drag and Drop Uploader */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            uploadFiles(e.dataTransfer.files);
          }}
          className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
            dragging
              ? 'border-[#C89B24] bg-[#FBF4DE]'
              : 'border-[#C3CCC6] bg-[#F6F7F6] hover:border-[#1C3D2B]'
          }`}
        >
          <Upload className="w-6 h-6 mx-auto text-[#1C3D2B] mb-2" />
          <p className="text-sm font-medium text-[#14241B]">
            Drop files here or{' '}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-[#1C3D2B] underline font-semibold cursor-pointer"
            >
              browse from device
            </button>
          </p>
          <p className="mt-1 text-xs text-[#55635B]">
            PDF, scanned PDF, DOCX, TXT, Markdown, XLSX/CSV, PNG/JPG/WEBP, MP3/WAV/MP4 audio or video (max 25 MB each).
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp,.mp3,.wav,.webm,.mp4"
            onChange={(e) => uploadFiles(e.target.files)}
          />
          {uploading && (
            <p className="mt-3 text-xs font-medium text-[#5A4104]">
              Uploading, running extraction, checking scan quality, and indexing clauses…
            </p>
          )}
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-lg bg-[#FBEAEA] border border-[#E7B5B5] text-xs text-[#7D1D1E]">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3 rounded-lg bg-[#E9F5EE] border border-[#BBDAC6] text-xs text-[#1D633A]">
            {notice}
          </div>
        )}

        {/* New Collection Inline Form */}
        {showNewCol && (
          <form onSubmit={handleCreateCollection} className="flex items-center gap-2 p-3 rounded-lg bg-[#F6F7F6] border border-[#DDE2DF]">
            <input
              type="text"
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder="Collection name (e.g. Annexures, Judgments)"
              className="flex-1 h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
            />
            <button type="submit" className="h-9 px-4 text-xs font-semibold rounded-md bg-[#1C3D2B] text-white cursor-pointer">
              Add
            </button>
          </form>
        )}

        {/* Paste Text Form */}
        {showPaste && (
          <form onSubmit={handlePasteSubmit} className="p-4 rounded-xl border border-[#DDE2DF] bg-white space-y-3">
            <h2 className="text-sm font-semibold text-[#14241B]">Add pasted text source</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder="Document title"
                className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] text-[#14241B]"
              />
              <input
                type="text"
                value={pasteTags}
                onChange={(e) => setPasteTags(e.target.value)}
                placeholder="Tags (comma-separated)"
                className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] text-[#14241B]"
              />
            </div>
            <textarea
              required
              rows={6}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste clause text, statutory excerpt, email correspondence, or court order…"
              className="w-full p-3 text-xs rounded-md border border-[#C3CCC6] text-[#14241B]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowPaste(false)} className="px-3 py-1.5 text-xs text-[#55635B] cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                className="px-4 py-1.5 text-xs font-semibold rounded-md bg-[#D9AD31] text-[#14241B] hover:bg-[#C89B24] cursor-pointer"
              >
                Save &amp; index
              </button>
            </div>
          </form>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveCollection('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                activeCollection === 'all' ? 'bg-[#1C3D2B] text-white' : 'text-[#55635B] hover:bg-[#F6F7F6]'
              }`}
            >
              All ({documents.filter((d) => !d.isDeleted).length})
            </button>
            {collections.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveCollection(c.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  activeCollection === c.id ? 'bg-[#1C3D2B] text-white' : 'text-[#55635B] hover:bg-[#F6F7F6]'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by title, type, or tag…"
            className="h-8 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B] w-60"
          />
        </div>

        {/* Documents Table */}
        <div className="border border-[#DDE2DF] rounded-xl overflow-x-auto bg-white">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#F6F7F6] border-b border-[#DDE2DF] text-[#55635B]">
              <tr>
                <th className="py-2.5 px-3 w-10">Use</th>
                <th className="py-2.5 px-3 font-semibold text-[#14241B]">Source</th>
                <th className="py-2.5 px-3 font-semibold text-[#14241B]">Type</th>
                <th className="py-2.5 px-3 font-semibold text-[#14241B]">Status &amp; progress</th>
                <th className="py-2.5 px-3 font-semibold text-[#14241B]">Pages</th>
                <th className="py-2.5 px-3 font-semibold text-[#14241B] text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF1EE]">
              {filteredDocs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-[#55635B]">
                    No sources match your current filter. Upload a document or paste text above.
                  </td>
                </tr>
              ) : (
                filteredDocs.map((doc) => {
                  const job = jobs.find((j) => j.documentId === doc.id);
                  const selected = selectedSourceIds.includes(doc.id);
                  return (
                    <tr key={doc.id} className="hover:bg-[#F6F7F6]/70">
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={doc.status !== 'ready'}
                          aria-label={`Select ${doc.title}`}
                          onChange={() => onToggleSelectedSource(doc.id)}
                          className="accent-[#1C3D2B]"
                        />
                      </td>
                      <td className="py-3 px-3 max-w-[300px]">
                        <p className="font-medium text-[#14241B] truncate">{doc.title}</p>
                        <p className="text-[11px] text-[#55635B] truncate mt-0.5">
                          v{doc.versionNumber} · {formatBytes(doc.sizeBytes)}
                          {doc.documentDate ? ` · ${doc.documentDate}` : ''}
                          {doc.tags.length > 0 ? ` · ${doc.tags.join(', ')}` : ''}
                        </p>
                        {doc.hasUncertainFields && (
                          <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#945D00]">
                            <AlertTriangle className="w-3 h-3" />
                            Contains flagged scan or unsigned notice
                          </p>
                        )}
                        {doc.duplicateOf && (
                          <p className="mt-0.5 text-[11px] text-[#945D00]">Possible duplicate content detected</p>
                        )}
                      </td>
                      <td className="py-3 px-3 text-[#283C31] whitespace-nowrap">{doc.docType}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            doc.status === 'ready'
                              ? 'text-[#1D633A]'
                              : doc.status === 'failed'
                              ? 'text-[#9E2A2B]'
                              : 'text-[#945D00]'
                          }`}
                        >
                          {STATUS_DISPLAY[doc.status]}
                        </span>
                        {doc.status !== 'ready' && (
                          <div className="w-28 h-1.5 bg-[#EEF1EE] rounded-full mt-1 overflow-hidden">
                            <div
                              className="h-full bg-[#C89B24]"
                              style={{ width: `${Math.max(8, doc.progressPct)}%` }}
                            />
                          </div>
                        )}
                        {(doc.errorMessage || job?.lastError) && (
                          <p className="text-[11px] text-[#9E2A2B] mt-0.5 max-w-[200px] truncate">
                            {doc.errorMessage || job?.lastError}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-3 tabular-nums text-[#283C31]">{doc.pageCount || '—'}</td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onPreview({
                                documentId: doc.id,
                                documentTitle: doc.title,
                                pageNumber: 1,
                                quote: '',
                                sourceUrl: doc.sourceUrl,
                                precisionAvailable: false,
                              })
                            }
                            aria-label={`Preview ${doc.title}`}
                            className="p-1.5 rounded text-[#1C3D2B] hover:bg-[#EDF3EF] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReprocess(doc.id)}
                            aria-label={`Reprocess ${doc.title}`}
                            className="p-1.5 rounded text-[#55635B] hover:bg-[#EDF3EF] hover:text-[#1C3D2B] cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === doc.id}
                            onClick={() => handleDelete(doc.id)}
                            aria-label={`Delete ${doc.title}`}
                            className="p-1.5 rounded text-[#55635B] hover:bg-[#FBEAEA] hover:text-[#9E2A2B] cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
