import React, { useState } from 'react';
import { Bookmark, Download, FileDown, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  ExportRecord,
  LegalCase,
  PromptTemplate,
  ResearchThread,
  SavedAnswer,
} from '../shared/types';

interface ReportsViewProps {
  activeCase: LegalCase;
  activeThread: ResearchThread | null;
  savedAnswers: SavedAnswer[];
  templates: PromptTemplate[];
  exportsList: ExportRecord[];
  onRefreshAll: () => Promise<void>;
}

export function ReportsView({
  activeCase,
  activeThread,
  savedAnswers,
  templates,
  exportsList,
  onRefreshAll,
}: ReportsViewProps) {
  const [tab, setTab] = useState<'exports' | 'saved' | 'templates'>('exports');
  const [reportTitle, setReportTitle] = useState(`${activeCase.title} — Research Brief`);
  const [exportFormat, setExportFormat] = useState<'pdf' | 'docx'>('pdf');
  const [exportScope, setExportScope] = useState<'thread' | 'case'>('case');
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('Agreement Review');
  const [tplPrompt, setTplPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleExport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTitle.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ exportRecord: ExportRecord }>(
        `/api/cases/${activeCase.id}/exports`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: reportTitle.trim(),
            format: exportFormat,
            threadId: exportScope === 'thread' && activeThread ? activeThread.id : undefined,
          }),
        }
      );
      setNotice(`Generated ${res.exportRecord.format.toUpperCase()} report with ${res.exportRecord.citationCount} verified reference(s).`);
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!tplName.trim() || !tplPrompt.trim()) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          caseId: activeCase.id,
          name: tplName.trim(),
          category: tplCategory,
          promptInstructions: tplPrompt.trim(),
        }),
      });
      setTplName('');
      setTplPrompt('');
      setNotice('Custom research template saved.');
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save template.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSaved(id: string) {
    await apiFetch(`/api/saved-answers/${id}`, { method: 'DELETE' });
    await onRefreshAll();
  }

  async function handleDeleteTemplate(id: string) {
    await apiFetch(`/api/templates/${id}`, { method: 'DELETE' });
    await onRefreshAll();
  }

  return (
    <div className="h-full overflow-y-auto workspace-scroll px-4 lg:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#14241B]">
              Reports, Saved Answers &amp; Templates
            </h1>
            <p className="mt-1 text-xs text-[#55635B]">
              Export cited briefs as PDF or DOCX with expiring private download links.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#F6F7F6] rounded-lg">
            {(
              [
                { id: 'exports', label: 'Exports' },
                { id: 'saved', label: `Saved (${savedAnswers.length})` },
                { id: 'templates', label: `Templates (${templates.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  tab === item.id ? 'bg-white text-[#14241B] border border-[#DDE2DF]' : 'text-[#55635B]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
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

        {tab === 'exports' && (
          <div className="space-y-6">
            <form onSubmit={handleExport} className="p-5 rounded-xl border border-[#DDE2DF] bg-[#F6F7F6] space-y-3">
              <h2 className="text-sm font-semibold text-[#14241B]">Generate cited report</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={reportTitle}
                  onChange={(e) => setReportTitle(e.target.value)}
                  placeholder="Report title"
                  className="md:col-span-2 h-10 px-3 text-xs rounded-lg border border-[#C3CCC6] bg-white text-[#14241B]"
                />
                <select
                  aria-label="Export format"
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'pdf' | 'docx')}
                  className="h-10 px-3 text-xs rounded-lg border border-[#C3CCC6] bg-white text-[#14241B]"
                >
                  <option value="pdf">PDF document (.pdf)</option>
                  <option value="docx">Word document (.docx)</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-4 text-xs text-[#283C31]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={exportScope === 'case'}
                      onChange={() => setExportScope('case')}
                      className="accent-[#1C3D2B]"
                    />
                    All threads in this case
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      disabled={!activeThread}
                      checked={exportScope === 'thread'}
                      onChange={() => setExportScope('thread')}
                      className="accent-[#1C3D2B]"
                    />
                    Active thread only
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#D9AD31] hover:bg-[#C89B24] text-[#14241B] cursor-pointer disabled:opacity-60"
                >
                  <FileDown className="w-4 h-4" />
                  {busy ? 'Building…' : `Create ${exportFormat.toUpperCase()}`}
                </button>
              </div>
            </form>

            <div className="border border-[#DDE2DF] rounded-xl bg-white divide-y divide-[#EEF1EE]">
              {exportsList.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#55635B]">
                  No reports generated yet. Create a PDF or DOCX brief above.
                </div>
              ) : (
                exportsList.map((ex) => (
                  <div key={ex.id} className="p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#14241B] truncate">{ex.title}</p>
                      <p className="text-[11px] text-[#55635B] tabular-nums">
                        {ex.format.toUpperCase()} · {ex.citationCount} reference(s) · {ex.createdAt.slice(0, 10)} · Private link expires in 5 min
                      </p>
                    </div>
                    <a
                      href={ex.downloadUrl}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1C3D2B] text-white hover:bg-[#142E20] shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </a>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'saved' && (
          <div className="space-y-3">
            {savedAnswers.length === 0 ? (
              <div className="p-8 text-center border border-[#DDE2DF] rounded-xl text-xs text-[#55635B]">
                No saved answers yet. Click &ldquo;Save&rdquo; on any assistant reply in Chat to keep it here.
              </div>
            ) : (
              savedAnswers.map((item) => (
                <article key={item.id} className="p-4 border border-[#DDE2DF] rounded-xl bg-white space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14241B]">
                        <Bookmark className="w-3.5 h-3.5 text-[#C89B24]" />
                        <span className="truncate">{item.title}</span>
                      </div>
                      <p className="text-[11px] text-[#55635B] tabular-nums mt-0.5">
                        {item.citations.length} verified citation(s) · {item.createdAt.slice(0, 10)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteSaved(item.id)}
                      className="p-1.5 text-[#55635B] hover:text-[#9E2A2B] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-xs leading-relaxed text-[#283C31] whitespace-pre-wrap">{item.content}</p>
                </article>
              ))
            )}
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-5">
            <form onSubmit={handleCreateTemplate} className="p-4 border border-[#DDE2DF] rounded-xl bg-[#F6F7F6] space-y-3">
              <h2 className="text-sm font-semibold text-[#14241B]">Create custom research template</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  required
                  type="text"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Template name (e.g. Indemnity Audit)"
                  className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
                />
                <input
                  type="text"
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value)}
                  placeholder="Category"
                  className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
                />
              </div>
              <textarea
                required
                rows={3}
                value={tplPrompt}
                onChange={(e) => setTplPrompt(e.target.value)}
                placeholder="Instructions for how LegalAssist AI should review clauses or structure the answer…"
                className="w-full p-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-[#1C3D2B] text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save template
              </button>
            </form>

            <div className="space-y-2.5">
              {templates.map((tpl) => (
                <div key={tpl.id} className="p-4 border border-[#DDE2DF] rounded-xl bg-white flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-[#14241B]">{tpl.name}</p>
                    <p className="text-[11px] text-[#55635B]">{tpl.category}</p>
                    <p className="mt-1.5 text-xs text-[#283C31]">{tpl.promptInstructions}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(tpl.id)}
                    className="p-1.5 text-[#55635B] hover:text-[#9E2A2B] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
