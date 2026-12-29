import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  Copy,
  Edit2,
  FileSearch,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  ChatMessage,
  CitationViewerTarget,
  LegalCase,
  LegalDocument,
  PromptTemplate,
  ResearchMode,
  ResearchThread,
  SupportedLanguage,
  SystemStatus,
  VerifiedClaim,
} from '../shared/types';

interface ChatWorkspaceProps {
  activeCase: LegalCase;
  activeThread: ResearchThread | null;
  messages: ChatMessage[];
  documents: LegalDocument[];
  templates: PromptTemplate[];
  systemStatus: SystemStatus | null;
  defaultLanguage: SupportedLanguage;
  onEnsureThread: () => Promise<ResearchThread>;
  onUpdateThreadSources: (threadId: string, sourceIds: string[]) => Promise<void>;
  onMessagesChanged: (msgs: ChatMessage[], thread?: ResearchThread) => void;
  onOpenCitation: (target: CitationViewerTarget) => void;
  onSaveAnswer: (msg: ChatMessage) => Promise<void>;
}

const MODE_LABELS: Array<{ id: ResearchMode; label: string }> = [
  { id: 'research', label: 'Research' },
  { id: 'agreement_review', label: 'Agreement Review' },
  { id: 'risk_audit', label: 'Risk Audit' },
  { id: 'student_explain', label: 'Student Explain' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'opposing_arguments', label: 'Opposing View' },
];

const CLAIM_CATEGORY_LABEL: Record<VerifiedClaim['category'], string> = {
  allegation: 'Allegation',
  finding: 'Finding',
  obligation: 'Obligation',
  optional_service: 'Optional service',
  target: 'Non-binding target',
  proposal: 'Proposal / draft',
  statute: 'Statute',
  fact: 'Record fact',
};

function buildSuggestedQuestions(docs: LegalDocument[], selectedIds: string[]): string[] {
  const active = docs.filter((d) => selectedIds.includes(d.id) && d.status === 'ready');
  const names = active.map((d) => `${d.title} ${d.tags.join(' ')}`).join(' ').toLowerCase();
  const suggestions: string[] = [];

  if (names.includes('amendment') || names.includes('payment')) {
    suggestions.push('Compare the payment timelines and flag any conflict between the agreement and amendment letter.');
  }
  if (names.includes('addendum') || names.includes('unsigned') || active.some((d) => d.hasUncertainFields)) {
    suggestions.push('Was Annexure B signed, and what is the stated retainer price or flagged scan uncertainty?');
  }
  if (names.includes('notice') || names.includes('reply')) {
    suggestions.push('Compare the ₹24,60,000 claim against the Clause 7.1 liability cap and both parties’ allegations.');
  }
  if (names.includes('contract act') || names.includes('statute')) {
    suggestions.push('Explain Sections 56, 73 and 74 of the Indian Contract Act in simple Hinglish for a law student.');
  }
  if (names.includes('transcript') || names.includes('audio')) {
    suggestions.push('What timestamps in the client call transcript discuss the Force Majeure notice and Annexure B?');
  }
  if (suggestions.length < 3) {
    suggestions.push('Build a chronological timeline separating obligations, allegations, and unverified proposals.');
    suggestions.push('Summarize all selected sources and clearly report any gaps or missing information.');
  }
  return suggestions.slice(0, 4);
}

export function ChatWorkspace({
  activeCase,
  activeThread,
  messages,
  documents,
  templates,
  systemStatus,
  defaultLanguage,
  onEnsureThread,
  onUpdateThreadSources,
  onMessagesChanged,
  onOpenCitation,
  onSaveAnswer,
}: ChatWorkspaceProps) {
  const [question, setQuestion] = useState('');
  const [mode, setMode] = useState<ResearchMode>(activeThread?.mode || 'research');
  const [language, setLanguage] = useState<SupportedLanguage>(activeThread?.language || defaultLanguage);

  React.useEffect(() => {
    if (activeThread) {
      setMode(activeThread.mode);
      setLanguage(activeThread.language);
    } else {
      setLanguage(defaultLanguage);
    }
  }, [activeThread?.id, activeThread?.mode, activeThread?.language, defaultLanguage]);
  const [sourceMode, setSourceMode] = useState<'gemini' | 'local_search'>(
    systemStatus?.geminiConfigured ? 'gemini' : 'local_search'
  );
  const [templateId, setTemplateId] = useState('');
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [jurisdictionFilter, setJurisdictionFilter] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const readyDocs = useMemo(
    () => documents.filter((d) => !d.isDeleted && d.status === 'ready'),
    [documents]
  );

  const selectedIds = useMemo(() => {
    if (activeThread) return activeThread.selectedSourceIds.filter((id) => readyDocs.some((d) => d.id === id));
    return readyDocs.map((d) => d.id);
  }, [activeThread, readyDocs]);

  const suggestedQuestions = useMemo(
    () => buildSuggestedQuestions(readyDocs, selectedIds),
    [readyDocs, selectedIds]
  );

  async function toggleSource(docId: string) {
    const thread = await onEnsureThread();
    const exists = selectedIds.includes(docId);
    const next = exists ? selectedIds.filter((id) => id !== docId) : [...selectedIds, docId];
    await onUpdateThreadSources(thread.id, next);
  }

  async function selectAllSources(all: boolean) {
    const thread = await onEnsureThread();
    await onUpdateThreadSources(thread.id, all ? readyDocs.map((d) => d.id) : []);
  }

  async function sendQuestion(promptOverride?: string, replaceMessageId?: string) {
    const text = (promptOverride ?? question).trim();
    if (!text || sending) return;

    setSending(true);
    setError('');
    try {
      const thread = await onEnsureThread();
      const res = await apiFetch<{
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
      }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          threadId: thread.id,
          question: text,
          sourceMode,
          mode,
          language,
          selectedSourceIds: selectedIds,
          jurisdictionFilter: jurisdictionFilter.trim() || undefined,
          templateId: templateId || undefined,
          replaceMessageId,
        }),
      });

      const refreshed = await apiFetch<{ thread: ResearchThread; messages: ChatMessage[] }>(
        `/api/threads/${thread.id}/messages`
      );
      onMessagesChanged(refreshed.messages, refreshed.thread);
      if (!promptOverride) setQuestion('');
      setEditingMsgId(null);
      if (res.assistantMessage.verifiedClaims.length > 0) {
        // Keep viewer closed until user clicks a citation for calm reading
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not complete research query.';
      setError(msg);
      if (activeThread) {
        try {
          const refreshed = await apiFetch<{ thread: ResearchThread; messages: ChatMessage[] }>(
            `/api/threads/${activeThread.id}/messages`
          );
          onMessagesChanged(refreshed.messages, refreshed.thread);
        } catch {
          // ignore secondary fetch failure
        }
      }
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteMessage(msgId: string) {
    try {
      await apiFetch(`/api/messages/${msgId}`, { method: 'DELETE' });
      onMessagesChanged(messages.filter((m) => m.id !== msgId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
    }
  }

  function handleCopy(msg: ChatMessage) {
    const text = msg.structuredPayload
      ? [
          msg.structuredPayload.directAnswer,
          ...msg.structuredPayload.sections.map((s) => `${s.heading}\n${s.body || (s.items || []).join('\n')}`),
          msg.verifiedClaims.length
            ? `References:\n${msg.verifiedClaims.map((c) => `[${c.evidenceId}] ${c.documentTitle} p.${c.pageNumber}: "${c.quote}"`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n')
      : msg.content;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  async function handleSave(msg: ChatMessage) {
    await onSaveAnswer(msg);
    setSavedId(msg.id);
    setTimeout(() => setSavedId(null), 1800);
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-white">
      {/* Compact Workspace Controls Strip */}
      <div className="px-4 lg:px-6 py-2.5 border-b border-[#DDE2DF] bg-[#F6F7F6] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 overflow-x-auto max-w-full">
          {MODE_LABELS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                mode === m.id
                  ? 'bg-[#1C3D2B] text-white'
                  : 'text-[#55635B] hover:text-[#14241B] hover:bg-[#E7ECE9]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowSourcePicker((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#C3CCC6] bg-white text-[#14241B] hover:border-[#C89B24] transition-colors whitespace-nowrap cursor-pointer tabular-nums"
          >
            <FileSearch className="w-3.5 h-3.5 text-[#1C3D2B]" />
            <span>
              Sources {selectedIds.length}/{readyDocs.length}
            </span>
          </button>

          <select
            aria-label="Response language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
            className="h-8 px-2 text-xs font-medium rounded-md border border-[#C3CCC6] bg-white text-[#14241B] cursor-pointer"
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
            <option value="hinglish">Hinglish</option>
          </select>

          <div className="flex items-center p-0.5 bg-[#E7ECE9] rounded-md">
            <button
              type="button"
              onClick={() => setSourceMode('gemini')}
              className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                sourceMode === 'gemini' ? 'bg-white text-[#14241B]' : 'text-[#55635B]'
              }`}
            >
              Gemini
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('local_search')}
              className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                sourceMode === 'local_search' ? 'bg-white text-[#14241B]' : 'text-[#55635B]'
              }`}
            >
              Local Search
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Selected Sources Filter Panel */}
      {showSourcePicker && (
        <div className="px-4 lg:px-6 py-3 border-b border-[#DDE2DF] bg-[#FBF4DE]/50 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#14241B]">
              Approved sources for this research thread
            </span>
            <div className="flex items-center gap-3 text-xs">
              <input
                type="text"
                value={jurisdictionFilter}
                onChange={(e) => setJurisdictionFilter(e.target.value)}
                placeholder="Filter jurisdiction (e.g. Maharashtra)"
                className="h-7 px-2.5 text-xs rounded border border-[#C3CCC6] bg-white text-[#14241B]"
              />
              <button
                type="button"
                onClick={() => selectAllSources(true)}
                className="text-[#1C3D2B] font-medium hover:underline cursor-pointer"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => selectAllSources(false)}
                className="text-[#55635B] hover:underline cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          {readyDocs.length === 0 ? (
            <p className="text-xs text-[#55635B]">
              No indexed sources are ready yet. Upload or paste documents in the Knowledge Base.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {readyDocs.map((doc) => {
                const checked = selectedIds.includes(doc.id);
                return (
                  <label
                    key={doc.id}
                    className={`flex items-start gap-2 p-2 rounded-md border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-white border-[#C89B24]'
                        : 'bg-[#F6F7F6] border-[#DDE2DF] text-[#55635B]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSource(doc.id)}
                      className="mt-0.5 accent-[#1C3D2B]"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-[#14241B] truncate">{doc.title}</span>
                      <span className="block text-[11px] text-[#55635B]">
                        {doc.docType} · {doc.pageCount}p{doc.hasUncertainFields ? ' · Review flag' : ''}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Gemini Unavailable Notice */}
      {sourceMode === 'gemini' && systemStatus && !systemStatus.geminiConfigured && (
        <div className="mx-4 lg:mx-6 mt-3 px-3.5 py-2.5 rounded-lg bg-[#FEF5E1] border border-[#E5CD84] flex flex-wrap items-center justify-between gap-2 text-xs text-[#5A4104]">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              Gemini is currently unavailable (GEMINI_API_KEY not configured on the server). Use
              Local Search to inspect verified passages without AI.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSourceMode('local_search')}
            className="px-2.5 py-1 rounded bg-[#D9AD31] text-[#14241B] font-semibold hover:bg-[#C89B24] cursor-pointer whitespace-nowrap"
          >
            Switch to Local Search
          </button>
        </div>
      )}

      {/* Conversation Viewport */}
      <div className="flex-1 overflow-y-auto workspace-scroll px-4 lg:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {messages.length === 0 ? (
            <div className="py-6 space-y-6">
              <div>
                <p className="text-xs font-medium text-[#55635B] mb-1.5">
                  {activeCase.jurisdiction} · {activeCase.matterType}
                </p>
                <h2 className="font-display text-2xl lg:text-3xl font-semibold text-[#14241B] tracking-tight [text-wrap:balance]">
                  {activeCase.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#55635B] max-w-2xl">
                  {activeCase.summary ||
                    'Ask a question about your selected sources. Every claim will be checked against exact source text before being shown.'}
                </p>
              </div>

              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-[#283C31]">
                  Suggested questions for selected sources
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {suggestedQuestions.map((sq, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => sendQuestion(sq)}
                      className="text-left p-3.5 rounded-lg border border-[#DDE2DF] bg-[#F6F7F6] hover:bg-[#FBF4DE] hover:border-[#C89B24] text-xs leading-relaxed text-[#14241B] transition-colors cursor-pointer"
                    >
                      {sq}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <article
                key={msg.id}
                className={
                  msg.role === 'user'
                    ? 'flex justify-end'
                    : 'border-b border-[#EEF1EE] pb-6'
                }
              >
                {msg.role === 'user' ? (
                  <div className="max-w-xl bg-[#EDF3EF] text-[#14241B] rounded-xl px-4 py-3 text-sm leading-relaxed">
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                    <div className="mt-2 flex items-center justify-end gap-2 text-[11px] text-[#55635B]">
                      <button
                        type="button"
                        onClick={() => {
                          setQuestion(msg.content);
                          setEditingMsgId(msg.id);
                          textareaRef.current?.focus();
                        }}
                        className="inline-flex items-center gap-1 hover:text-[#14241B] cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => sendQuestion(msg.content, msg.id)}
                        className="inline-flex items-center gap-1 hover:text-[#14241B] cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" /> Retry
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg.id)}
                        className="inline-flex items-center gap-1 hover:text-[#9E2A2B] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#55635B]">
                      <span>
                        <strong className="text-[#14241B] font-semibold">
                          {msg.sourceMode === 'local_search'
                            ? 'Local Evidence Search'
                            : msg.modelUsed || 'Gemini'}
                        </strong>
                        {' · '}
                        <span className="tabular-nums">
                          {msg.verifiedClaims.length} verified citation{msg.verifiedClaims.length === 1 ? '' : 's'}
                        </span>
                        {msg.retriedVerification ? ' · Re-verified once' : ''}
                      </span>

                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#14241B] cursor-pointer"
                        >
                          {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-[#1D633A]" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSave(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#14241B] cursor-pointer"
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                          <span>{savedId === msg.id ? 'Saved' : 'Save'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteMessage(msg.id)}
                          className="inline-flex items-center gap-1 hover:text-[#9E2A2B] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    {/* Direct Answer First */}
                    <p className="text-[15px] leading-relaxed text-[#14241B]">
                      {msg.structuredPayload?.directAnswer || msg.content}
                    </p>

                    {/* Structured Sections (prose, lists, comparison tables) */}
                    {msg.structuredPayload?.sections?.map((sec, idx) => (
                      <div key={idx} className="space-y-2">
                        <h3 className="font-display text-base font-semibold text-[#14241B]">
                          {sec.heading}
                        </h3>
                        {sec.body && (
                          <p className="text-sm leading-relaxed text-[#283C31]">{sec.body}</p>
                        )}
                        {sec.items && sec.items.length > 0 && (
                          <ul className="list-disc pl-5 space-y-1 text-sm text-[#283C31]">
                            {sec.items.map((item, ii) => (
                              <li key={ii}>{item}</li>
                            ))}
                          </ul>
                        )}
                        {sec.type === 'table' && sec.tableHeaders && sec.tableRows && (
                          <div className="overflow-x-auto border border-[#DDE2DF] rounded-lg">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead className="bg-[#F6F7F6] border-b border-[#DDE2DF]">
                                <tr>
                                  {sec.tableHeaders.map((h, hi) => (
                                    <th key={hi} className="px-3 py-2 font-semibold text-[#14241B]">
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#EEF1EE]">
                                {sec.tableRows.map((row, ri) => (
                                  <tr key={ri} className="hover:bg-[#F6F7F6]/60">
                                    {row.map((cell, ci) => (
                                      <td key={ci} className="px-3 py-2 text-[#283C31] align-top">
                                        {cell}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ))}

                    {/* Contrary Evidence Notice */}
                    {msg.structuredPayload?.contraryEvidenceNotes &&
                      msg.structuredPayload.contraryEvidenceNotes.length > 0 && (
                        <div className="p-3.5 rounded-lg bg-[#FEF5E1] border border-[#E5CD84] space-y-1">
                          <p className="text-xs font-semibold text-[#5A4104]">
                            Contrary evidence detected
                          </p>
                          {msg.structuredPayload.contraryEvidenceNotes.map((note, i) => (
                            <p key={i} className="text-xs text-[#5A4104] leading-relaxed">
                              • {note}
                            </p>
                          ))}
                        </div>
                      )}

                    {/* Clickable Verified Citations */}
                    {msg.verifiedClaims.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <p className="text-xs font-semibold text-[#283C31]">
                          Verified references (click to inspect source)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {msg.verifiedClaims.map((claim) => (
                            <button
                              key={claim.id}
                              type="button"
                              onClick={() =>
                                onOpenCitation({
                                  documentId: claim.documentId,
                                  documentTitle: claim.documentTitle,
                                  pageNumber: claim.pageNumber,
                                  quote: claim.quote,
                                  evidenceId: claim.evidenceId,
                                  clauseRef: claim.clauseRef,
                                  timestampStart: claim.timestampStart,
                                  sourceUrl: claim.sourceUrl,
                                  coordinates: claim.coordinates,
                                  precisionAvailable: claim.precisionAvailable,
                                  uncertainty: claim.uncertainty,
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#FBF4DE] hover:bg-[#F3E4B3] border border-[#E5CD84] text-xs text-[#14241B] transition-colors cursor-pointer text-left max-w-full"
                            >
                              <span className="font-mono text-[11px] font-semibold text-[#5A4104] shrink-0">
                                {claim.evidenceId}
                              </span>
                              <span className="truncate max-w-[180px]">{claim.documentTitle}</span>
                              <span className="text-[#55635B] shrink-0 tabular-nums">
                                p.{claim.pageNumber}
                              </span>
                            </button>
                          ))}
                        </div>
                        <div className="text-[11px] text-[#55635B] space-y-1 pt-1">
                          {msg.verifiedClaims.slice(0, 4).map((c) => (
                            <p key={c.id}>
                              <span className="font-medium text-[#283C31]">
                                {CLAIM_CATEGORY_LABEL[c.category] || 'Fact'}:
                              </span>{' '}
                              {c.text}{' '}
                              <span className="font-mono text-[10px]">[{c.evidenceId}]</span>
                            </p>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Gaps, Uncertainties & Omitted Claims */}
                    {(msg.gapsAndUncertainties.length > 0 || msg.omittedClaims.length > 0) && (
                      <div className="p-3 rounded-lg bg-[#F6F7F6] border border-[#DDE2DF] space-y-1">
                        <p className="text-xs font-semibold text-[#283C31]">Gaps &amp; review notes</p>
                        {msg.gapsAndUncertainties.map((g, i) => (
                          <p key={i} className="text-xs text-[#55635B]">
                            • {g}
                          </p>
                        ))}
                        {msg.omittedClaims.length > 0 && (
                          <p className="text-xs text-[#55635B]">
                            • {msg.omittedClaims.length} unverified claim(s) were omitted because exact source text could not be confirmed.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Follow-up suggestions */}
                    {msg.structuredPayload?.suggestedFollowUps &&
                      msg.structuredPayload.suggestedFollowUps.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {msg.structuredPayload.suggestedFollowUps.slice(0, 3).map((fu, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => sendQuestion(fu)}
                              className="px-2.5 py-1 text-xs rounded-md border border-[#DDE2DF] text-[#1C3D2B] hover:border-[#C89B24] hover:bg-[#FBF4DE] transition-colors cursor-pointer"
                            >
                              {fu}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>
                )}
              </article>
            ))
          )}

          {sending && (
            <div className="py-4 text-sm text-[#55635B] flex items-center gap-2.5">
              <span className="inline-block w-4 h-4 border-2 border-[#C89B24] border-t-transparent rounded-full animate-spin" />
              <span>
                {sourceMode === 'local_search'
                  ? 'Searching selected evidence passages…'
                  : 'Retrieving evidence, generating analysis, and verifying exact quotes…'}
              </span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-[#FBEAEA] border border-[#E7B5B5] text-xs text-[#7D1D1E] flex items-start justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError('')}
                className="font-semibold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Composer */}
      <div className="px-4 lg:px-6 py-3 border-t border-[#DDE2DF] bg-white">
        <div className="max-w-3xl mx-auto">
          {editingMsgId && (
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#5A4104]">
              <span>Editing an earlier question — sending will replace that turn.</span>
              <button
                type="button"
                onClick={() => {
                  setEditingMsgId(null);
                  setQuestion('');
                }}
                className="underline cursor-pointer"
              >
                Cancel edit
              </button>
            </div>
          )}

          <div className="border border-[#C3CCC6] focus-within:border-[#C89B24] rounded-xl bg-white p-2.5 flex flex-col gap-2">
            <textarea
              ref={textareaRef}
              rows={2}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendQuestion(undefined, editingMsgId || undefined);
                }
              }}
              placeholder="Ask in English, Hindi, or Hinglish about your selected case documents…"
              className="w-full resize-none text-sm text-[#14241B] placeholder:text-[#7A877F] focus:outline-none bg-transparent"
            />
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EEF1EE]">
              <div className="flex items-center gap-2 min-w-0">
                <select
                  aria-label="Optional custom template"
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                  className="h-7 px-2 text-[11px] rounded border border-[#DDE2DF] bg-[#F6F7F6] text-[#283C31] max-w-[190px] truncate cursor-pointer"
                >
                  <option value="">No template</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <span className="hidden sm:inline text-[11px] text-[#55635B] truncate">
                  {sourceMode === 'local_search' ? 'Offline passage search' : 'Strict citation check enabled'}
                </span>
              </div>

              <button
                type="button"
                disabled={sending || !question.trim()}
                onClick={() => sendQuestion(undefined, editingMsgId || undefined)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#D9AD31] hover:bg-[#C89B24] text-[#14241B] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sourceMode === 'local_search' ? 'Search' : 'Analyze'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
