import React, { useState } from 'react';
import { Briefcase, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { LegalCase } from '../shared/types';

interface CasesViewProps {
  cases: LegalCase[];
  activeCaseId: string | null;
  onSelectCase: (caseId: string) => void;
  onCasesChanged: () => Promise<void>;
}

export function CasesView({
  cases,
  activeCaseId,
  onSelectCase,
  onCasesChanged,
}: CasesViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [courtOrForum, setCourtOrForum] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India');
  const [matterType, setMatterType] = useState('Commercial Dispute');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ legalCase: LegalCase }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          title,
          courtOrForum,
          jurisdiction,
          matterType,
          referenceNumber,
          summary,
        }),
      });
      setTitle('');
      setCourtOrForum('');
      setReferenceNumber('');
      setSummary('');
      setShowCreate(false);
      await onCasesChanged();
      onSelectCase(res.legalCase.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create case.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(caseId: string) {
    setError('');
    try {
      await apiFetch(`/api/cases/${caseId}`, { method: 'DELETE' });
      await onCasesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete case.');
    }
  }

  return (
    <div className="h-full overflow-y-auto workspace-scroll px-4 lg:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#14241B]">Cases &amp; Matters</h1>
            <p className="mt-1 text-xs text-[#55635B]">
              Each matter keeps its own documents, search index, chat history, web snapshots, and exports completely separate.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#D9AD31] hover:bg-[#C89B24] text-[#14241B] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Case
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-lg bg-[#FBEAEA] border border-[#E7B5B5] text-xs text-[#7D1D1E]">
            {error}
          </div>
        )}

        {showCreate && (
          <form onSubmit={handleCreate} className="p-5 rounded-xl border border-[#DDE2DF] bg-[#F6F7F6] space-y-3">
            <h2 className="text-sm font-semibold text-[#14241B]">Create isolated matter</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                required
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Case or matter title"
                className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
              />
              <input
                type="text"
                value={courtOrForum}
                onChange={(e) => setCourtOrForum(e.target.value)}
                placeholder="Court / Tribunal (e.g. Delhi High Court)"
                className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
              />
              <input
                type="text"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                placeholder="Jurisdiction (e.g. India — Delhi)"
                className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
              />
              <input
                type="text"
                value={matterType}
                onChange={(e) => setMatterType(e.target.value)}
                placeholder="Matter type (e.g. Writ, Arbitration, Contract)"
                className="h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
              />
            </div>
            <input
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="Internal reference or filing number (optional)"
              className="w-full h-9 px-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
            />
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Brief factual overview (optional)"
              className="w-full p-3 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-1.5 text-xs text-[#55635B] cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 text-xs font-semibold rounded-md bg-[#1C3D2B] text-white cursor-pointer"
              >
                {busy ? 'Creating…' : 'Create Case'}
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#DDE2DF] border border-[#DDE2DF] rounded-xl bg-white overflow-hidden">
          {cases.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#55635B]">
              No cases yet. Create your first matter above.
            </div>
          ) : (
            cases.map((c) => {
              const isActive = c.id === activeCaseId;
              return (
                <div
                  key={c.id}
                  className={`p-4 flex flex-wrap items-center justify-between gap-4 transition-colors ${
                    isActive ? 'bg-[#FBF4DE]/55' : 'hover:bg-[#F6F7F6]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-[#55635B]">
                      <Briefcase className="w-3.5 h-3.5 text-[#1C3D2B] shrink-0" />
                      <span>{c.jurisdiction}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.matterType}</span>
                      {c.isSample && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#5A4104]">Fictional sample</span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1 font-display text-lg font-semibold text-[#14241B] truncate">
                      {c.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#55635B] tabular-nums">
                      {c.courtOrForum || 'Forum unspecified'} · {c.documentCount ?? 0} document(s)
                      {c.referenceNumber ? ` · ${c.referenceNumber}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectCase(c.id)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#1C3D2B] text-white'
                          : 'border border-[#C3CCC6] bg-white text-[#14241B] hover:border-[#C89B24]'
                      }`}
                    >
                      {isActive ? 'Active case' : 'Open case'}
                    </button>
                    {!c.isSample && (
                      <button
                        type="button"
                        onClick={() => handleDelete(c.id)}
                        aria-label={`Delete ${c.title}`}
                        className="p-1.5 rounded text-[#55635B] hover:text-[#9E2A2B] hover:bg-[#FBEAEA] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
