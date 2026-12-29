import { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  FileText,
  FolderOpen,
  Globe,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelRightOpen,
  Plus,
  Scale,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import { apiFetch } from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { CasesView } from './components/CasesView';
import { WebSourcesView } from './components/WebSourcesView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { SourceViewer } from './components/SourceViewer';
import type {
  ChatMessage,
  CitationViewerTarget,
  DocCollection,
  ExportRecord,
  IngestionJob,
  LegalCase,
  LegalDocument,
  PromptTemplate,
  ResearchThread,
  SavedAnswer,
  SystemStatus,
  UserProfile,
  WebSource,
} from './shared/types';

type ActiveSection = 'chat' | 'kb' | 'cases' | 'web' | 'reports' | 'settings';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [section, setSection] = useState<ActiveSection>('chat');
  const [historySearch, setHistorySearch] = useState('');

  const [cases, setCases] = useState<LegalCase[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [collections, setCollections] = useState<DocCollection[]>([]);
  const [documents, setDocuments] = useState<LegalDocument[]>([]);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [threads, setThreads] = useState<ResearchThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [webSources, setWebSources] = useState<WebSource[]>([]);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [viewerTarget, setViewerTarget] = useState<CitationViewerTarget | null>(null);

  const activeCase = cases.find((c) => c.id === activeCaseId) || cases[0] || null;
  const activeThread = threads.find((t) => t.id === activeThreadId) || null;

  const loadCases = useCallback(async () => {
    const res = await apiFetch<{ cases: LegalCase[] }>('/api/cases');
    setCases(res.cases);
    setActiveCaseId((prev) =>
      prev && res.cases.some((c) => c.id === prev) ? prev : res.cases[0]?.id || null
    );
  }, []);

  const loadCaseData = useCallback(async (caseId: string, q = '') => {
    const [docsRes, colRes, thrRes, savedRes, webRes, tplRes, expRes] = await Promise.all([
      apiFetch<{ documents: LegalDocument[]; jobs: IngestionJob[] }>(`/api/cases/${caseId}/documents`),
      apiFetch<{ collections: DocCollection[] }>(`/api/cases/${caseId}/collections`),
      apiFetch<{ threads: ResearchThread[] }>(`/api/cases/${caseId}/threads${q ? `?q=${encodeURIComponent(q)}` : ''}`),
      apiFetch<{ savedAnswers: SavedAnswer[] }>(`/api/cases/${caseId}/saved-answers`),
      apiFetch<{ webSources: WebSource[] }>(`/api/cases/${caseId}/web-sources`),
      apiFetch<{ templates: PromptTemplate[] }>(`/api/templates?caseId=${encodeURIComponent(caseId)}`),
      apiFetch<{ exports: ExportRecord[] }>(`/api/cases/${caseId}/exports`),
    ]);

    setDocuments(docsRes.documents);
    setJobs(docsRes.jobs);
    setCollections(colRes.collections);
    setThreads(thrRes.threads);
    setSavedAnswers(savedRes.savedAnswers);
    setWebSources(webRes.webSources);
    setTemplates(tplRes.templates);
    setExportsList(expRes.exports);

    setActiveThreadId((prev) =>
      prev && thrRes.threads.some((t) => t.id === prev) ? prev : thrRes.threads[0]?.id || null
    );
  }, []);

  // Initial session check
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const status = await apiFetch<SystemStatus>('/api/status');
        if (!cancelled) setSystemStatus(status);
        try {
          const me = await apiFetch<{ user: UserProfile; status: SystemStatus }>('/api/auth/me');
          if (!cancelled) {
            setUser(me.user);
            setSystemStatus(me.status);
          }
        } catch {
          // Not signed in yet
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load cases when authenticated
  useEffect(() => {
    if (!user) return;
    loadCases().catch(() => {});
  }, [user, loadCases]);

  // Load active case data when case changes or search changes
  useEffect(() => {
    if (!user || !activeCaseId) return;
    loadCaseData(activeCaseId, historySearch).catch(() => {});
  }, [user, activeCaseId, historySearch, loadCaseData]);

  // Load messages when active thread changes
  useEffect(() => {
    if (!user || !activeThreadId) {
      setMessages([]);
      return;
    }
    apiFetch<{ thread: ResearchThread; messages: ChatMessage[] }>(
      `/api/threads/${activeThreadId}/messages`
    )
      .then((res) => setMessages(res.messages))
      .catch(() => setMessages([]));
  }, [user, activeThreadId]);

  const handleAuthenticated = (profile: UserProfile, status: SystemStatus) => {
    setUser(profile);
    setSystemStatus(status);
    setSection('chat');
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setCases([]);
    setActiveCaseId(null);
    setThreads([]);
    setActiveThreadId(null);
    setMessages([]);
    setViewerTarget(null);
  };

  const handleNewResearch = async () => {
    if (!activeCase) return;
    const res = await apiFetch<{ thread: ResearchThread }>(
      `/api/cases/${activeCase.id}/threads`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'New Research',
          language: user?.preferredLanguage || 'en',
        }),
      }
    );
    setThreads((prev) => [res.thread, ...prev]);
    setActiveThreadId(res.thread.id);
    setMessages([]);
    setSection('chat');
  };

  const ensureThread = async (): Promise<ResearchThread> => {
    if (activeThread) return activeThread;
    const res = await apiFetch<{ thread: ResearchThread }>(
      `/api/cases/${activeCase!.id}/threads`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'New Research',
          language: user?.preferredLanguage || 'en',
        }),
      }
    );
    setThreads((prev) => [res.thread, ...prev]);
    setActiveThreadId(res.thread.id);
    return res.thread;
  };

  const updateThreadSources = async (threadId: string, sourceIds: string[]) => {
    const res = await apiFetch<{ thread: ResearchThread }>(`/api/threads/${threadId}`, {
      method: 'PATCH',
      body: JSON.stringify({ selectedSourceIds: sourceIds }),
    });
    setThreads((prev) => prev.map((t) => (t.id === threadId ? res.thread : t)));
  };

  const handleToggleKbSource = async (docId: string) => {
    const thr = await ensureThread();
    const exists = thr.selectedSourceIds.includes(docId);
    const next = exists
      ? thr.selectedSourceIds.filter((id) => id !== docId)
      : [...thr.selectedSourceIds, docId];
    await updateThreadSources(thr.id, next);
  };

  const handleDeleteThread = async (threadId: string) => {
    await apiFetch(`/api/threads/${threadId}`, { method: 'DELETE' });
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      if (activeThreadId === threadId) setActiveThreadId(next[0]?.id || null);
      return next;
    });
  };

  const handleSaveAnswer = async (msg: ChatMessage) => {
    if (!activeCase) return;
    await apiFetch(`/api/cases/${activeCase.id}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        title: activeThread?.title || 'Saved Legal Answer',
        content: msg.structuredPayload?.directAnswer || msg.content,
        threadId: msg.threadId,
        messageId: msg.id,
        citations: msg.verifiedClaims,
      }),
    });
    await loadCaseData(activeCase.id, historySearch);
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white text-sm text-[#55635B]">
        Loading LegalAssist AI…
      </div>
    );
  }

  if (!user) {
    return <AuthScreen systemStatus={systemStatus} onAuthenticated={handleAuthenticated} />;
  }

  const navItems: Array<{ id: ActiveSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'chat', label: 'Research Chat', icon: MessageSquare },
    { id: 'kb', label: 'Knowledge Base', icon: FolderOpen },
    { id: 'cases', label: 'Cases', icon: Briefcase },
    { id: 'web', label: 'Web Sources', icon: Globe },
    { id: 'reports', label: 'Reports', icon: FileText },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const readyCount = documents.filter((d) => !d.isDeleted && d.status === 'ready').length;

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-white text-[#14241B]">
      {/* Left Collapsible Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'w-[264px] flex' : 'hidden'
        } flex-col bg-[#F6F7F6] border-r border-[#DDE2DF] shrink-0 h-full transition-all`}
      >
        <div className="h-14 px-4 border-b border-[#DDE2DF] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded bg-[#1C3D2B] flex items-center justify-center text-[#D9AD31] shrink-0">
              <Scale className="w-3.5 h-3.5" />
            </span>
            <span className="font-display text-base font-semibold tracking-tight text-[#14241B] truncate">
              LegalAssist AI
            </span>
          </div>
          <button
            type="button"
            aria-label="Collapse sidebar"
            onClick={() => setSidebarOpen(false)}
            className="p-1.5 rounded text-[#55635B] hover:text-[#14241B] hover:bg-[#E7ECE9] cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* Case Switcher */}
        <div className="p-3 border-b border-[#DDE2DF] space-y-2">
          <label htmlFor="case-switcher" className="block text-[11px] font-medium text-[#55635B]">
            Active matter
          </label>
          <select
            id="case-switcher"
            value={activeCase?.id || ''}
            onChange={(e) => {
              setActiveCaseId(e.target.value);
              setViewerTarget(null);
            }}
            className="w-full h-9 px-2.5 text-xs font-medium rounded-md border border-[#C3CCC6] bg-white text-[#14241B] truncate cursor-pointer"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleNewResearch}
            disabled={!activeCase}
            className="w-full h-9 px-3 rounded-md bg-[#D9AD31] hover:bg-[#C89B24] text-[#14241B] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            New Research
          </button>
        </div>

        {/* Primary Navigation */}
        <nav className="p-2 border-b border-[#DDE2DF] space-y-0.5" aria-label="Workspace sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full px-3 py-2 rounded-md text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1C3D2B] text-white'
                    : 'text-[#283C31] hover:bg-[#E7ECE9]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Searchable Thread History */}
        <div className="flex-1 min-h-0 flex flex-col p-2.5">
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 text-[#55635B] absolute left-2.5 top-2.5 pointer-events-none" />
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search history…"
              aria-label="Search research history"
              className="w-full h-8 pl-8 pr-2.5 text-xs rounded-md border border-[#C3CCC6] bg-white text-[#14241B]"
            />
          </div>
          <div className="flex-1 overflow-y-auto workspace-scroll space-y-1">
            {threads.length === 0 ? (
              <p className="px-2 py-4 text-[11px] text-[#55635B]">No saved threads yet.</p>
            ) : (
              threads.map((t) => (
                <div
                  key={t.id}
                  className={`group flex items-center justify-between gap-1 px-2.5 py-2 rounded-md text-xs transition-colors ${
                    activeThreadId === t.id && section === 'chat'
                      ? 'bg-[#FBF4DE] text-[#14241B] font-medium'
                      : 'text-[#283C31] hover:bg-[#E7ECE9]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(t.id);
                      setSection('chat');
                    }}
                    className="flex-1 text-left truncate cursor-pointer"
                  >
                    {t.title}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete thread ${t.title}`}
                    onClick={() => handleDeleteThread(t.id)}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-[#55635B] hover:text-[#9E2A2B] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* User Footer */}
        <div className="p-3 border-t border-[#DDE2DF] flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <p className="font-medium text-[#14241B] truncate">{user.fullName}</p>
            <p className="text-[11px] text-[#55635B] truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            title="Sign out"
            className="p-1.5 rounded text-[#55635B] hover:text-[#9E2A2B] hover:bg-[#FBEAEA] cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Clean Single-Row Top Header */}
        <header className="h-14 px-4 lg:px-6 border-b border-[#DDE2DF] bg-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                aria-label="Open sidebar"
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 rounded text-[#55635B] hover:text-[#14241B] hover:bg-[#F6F7F6] cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}
            <p className="text-sm font-medium text-[#14241B] truncate">
              {activeCase ? activeCase.title : 'Select or create a case'}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs text-[#55635B] whitespace-nowrap tabular-nums">
              {readyCount} ready source{readyCount === 1 ? '' : 's'}
            </span>
            <button
              type="button"
              onClick={() => {
                if (viewerTarget) {
                  setViewerTarget(null);
                } else if (documents[0]) {
                  setViewerTarget({
                    documentId: documents[0].id,
                    documentTitle: documents[0].title,
                    pageNumber: 1,
                    quote: '',
                    sourceUrl: documents[0].sourceUrl,
                    precisionAvailable: false,
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#C3CCC6] text-[#14241B] hover:border-[#C89B24] cursor-pointer whitespace-nowrap"
            >
              <PanelRightOpen className="w-3.5 h-3.5" />
              <span>{viewerTarget ? 'Hide Source' : 'Source Viewer'}</span>
            </button>
          </div>
        </header>

        {/* Active View + Right-Hand Source Viewer */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          <main className="flex-1 min-w-0 h-full overflow-hidden">
            {section === 'cases' ? (
              <CasesView
                cases={cases}
                activeCaseId={activeCaseId}
                onSelectCase={(id) => {
                  setActiveCaseId(id);
                  setSection('chat');
                }}
                onCasesChanged={loadCases}
              />
            ) : section === 'settings' && systemStatus ? (
              <SettingsView
                user={user}
                systemStatus={systemStatus}
                onUserUpdated={(u, st) => {
                  setUser(u);
                  setSystemStatus(st);
                }}
              />
            ) : !activeCase ? (
              <CasesView
                cases={cases}
                activeCaseId={activeCaseId}
                onSelectCase={setActiveCaseId}
                onCasesChanged={loadCases}
              />
            ) : section === 'chat' ? (
              <ChatWorkspace
                activeCase={activeCase}
                activeThread={activeThread}
                messages={messages}
                documents={documents}
                templates={templates}
                systemStatus={systemStatus}
                defaultLanguage={user.preferredLanguage}
                onEnsureThread={ensureThread}
                onUpdateThreadSources={updateThreadSources}
                onMessagesChanged={(nextMsgs, updatedThread) => {
                  setMessages(nextMsgs);
                  if (updatedThread) {
                    setThreads((prev) =>
                      prev.map((t) => (t.id === updatedThread.id ? updatedThread : t))
                    );
                  }
                }}
                onOpenCitation={(target) => setViewerTarget(target)}
                onSaveAnswer={handleSaveAnswer}
              />
            ) : section === 'kb' ? (
              <KnowledgeBaseView
                activeCase={activeCase}
                documents={documents}
                collections={collections}
                jobs={jobs}
                selectedSourceIds={activeThread?.selectedSourceIds || documents.filter((d) => d.status === 'ready').map((d) => d.id)}
                onToggleSelectedSource={handleToggleKbSource}
                onRefresh={() => loadCaseData(activeCase.id, historySearch)}
                onPreview={(target) => setViewerTarget(target)}
              />
            ) : section === 'web' ? (
              <WebSourcesView
                activeCase={activeCase}
                webSources={webSources}
                onRefreshAll={() => loadCaseData(activeCase.id, historySearch)}
              />
            ) : section === 'reports' ? (
              <ReportsView
                activeCase={activeCase}
                activeThread={activeThread}
                savedAnswers={savedAnswers}
                templates={templates}
                exportsList={exportsList}
                onRefreshAll={() => loadCaseData(activeCase.id, historySearch)}
              />
            ) : null}
          </main>

          {viewerTarget && (
            <div className="fixed inset-0 z-40 lg:static lg:inset-auto lg:z-auto flex justify-end bg-black/25 lg:bg-transparent">
              <SourceViewer
                target={viewerTarget}
                onClose={() => setViewerTarget(null)}
                onDocumentUpdated={() => activeCase && loadCaseData(activeCase.id, historySearch)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
