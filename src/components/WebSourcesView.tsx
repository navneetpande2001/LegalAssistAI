import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, Globe, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { LegalCase, WebSource } from '../shared/types';

interface WebSourcesViewProps {
  activeCase: LegalCase;
  webSources: WebSource[];
  onRefreshAll: () => Promise<void>;
}

export function WebSourcesView({
  activeCase,
  webSources,
  onRefreshAll,
}: WebSourcesViewProps) {
  const [url, setUrl] = useState('');
  const [refreshHours, setRefreshHours] = useState(168);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ sitemapUrls?: string[] }>(
        `/api/cases/${activeCase.id}/web-sources/import`,
        {
          method: 'POST',
          body: JSON.stringify({ url: url.trim(), refreshIntervalHours: refreshHours }),
        }
      );
      setUrl('');
      setNotice(
        res.sitemapUrls?.length
          ? `Sitemap captured (${res.sitemapUrls.length} URL(s) listed). Review and approve before indexing.`
          : 'Snapshot captured. Review the text below and click Approve to index it into this case.'
      );
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import public URL.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh(id: string) {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/web-sources/${id}/refresh`, { method: 'POST' });
      setNotice('Refreshed snapshot and computed version diff.');
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed.');
    }
  }

  async function handleApprove(id: string) {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/web-sources/${id}/approve`, { method: 'POST' });
      setNotice('Approved snapshot and indexed into the case Knowledge Base.');
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    }
  }

  return (
    <div className="h-full overflow-y-auto workspace-scroll px-4 lg:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#14241B]">Website Sources</h1>
          <p className="mt-1 text-xs text-[#55635B]">
            Import permitted public web pages or sitemap XML files, compare version snapshots, and approve changes before they enter your Knowledge Base.
          </p>
        </div>

        <form onSubmit={handleImport} className="p-4 rounded-xl border border-[#DDE2DF] bg-[#F6F7F6] space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#1C3D2B]">
            <ShieldCheck className="w-4 h-4" />
            <span>Private, loopback, and local network addresses are automatically blocked.</span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.org/public-gazette-or-sitemap.xml"
              className="flex-1 h-10 px-3 text-xs rounded-lg border border-[#C3CCC6] bg-white text-[#14241B]"
            />
            <select
              aria-label="Refresh schedule"
              value={refreshHours}
              onChange={(e) => setRefreshHours(Number(e.target.value))}
              className="h-10 px-3 text-xs rounded-lg border border-[#C3CCC6] bg-white text-[#14241B]"
            >
              <option value={24}>Refresh daily</option>
              <option value={168}>Refresh weekly</option>
              <option value={720}>Refresh monthly</option>
            </select>
            <button
              type="submit"
              disabled={busy}
              className="h-10 px-5 text-xs font-semibold rounded-lg bg-[#D9AD31] hover:bg-[#C89B24] text-[#14241B] cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {busy ? 'Fetching…' : 'Capture snapshot'}
            </button>
          </div>
        </form>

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

        <div className="space-y-4">
          {webSources.length === 0 ? (
            <div className="p-10 text-center border border-[#DDE2DF] rounded-xl text-xs text-[#55635B]">
              No website sources added to this case yet.
            </div>
          ) : (
            webSources.map((ws) => (
              <article key={ws.id} className="border border-[#DDE2DF] rounded-xl bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-[#55635B]">
                      <Globe className="w-3.5 h-3.5 text-[#1C3D2B] shrink-0" />
                      <span>{ws.isSitemap ? 'Sitemap XML' : 'Web Page'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">v{ws.activeVersion}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          ws.approvalStatus === 'approved'
                            ? 'text-[#1D633A] font-medium'
                            : 'text-[#945D00] font-medium'
                        }
                      >
                        {ws.approvalStatus === 'approved' ? 'Approved' : 'Pending approval'}
                      </span>
                    </div>
                    <h2 className="mt-1 font-display text-base font-semibold text-[#14241B] truncate">
                      {ws.title}
                    </h2>
                    <a
                      href={ws.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 text-xs text-[#1C3D2B] hover:underline truncate max-w-full"
                    >
                      <span className="truncate">{ws.url}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRefresh(ws.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-[#C3CCC6] text-[#14241B] hover:border-[#C89B24] cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh
                    </button>
                    {ws.approvalStatus !== 'approved' && (
                      <button
                        type="button"
                        onClick={() => handleApprove(ws.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1C3D2B] text-white hover:bg-[#142E20] cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve
                      </button>
                    )}
                  </div>
                </div>

                {ws.snapshots && ws.snapshots.length > 0 && (
                  <div className="border-t border-[#EEF1EE] pt-3 space-y-2">
                    <p className="text-[11px] font-semibold text-[#283C31]">
                      Snapshot version comparison
                    </p>
                    <div className="space-y-1.5">
                      {ws.snapshots.slice(0, 3).map((s) => (
                        <div key={s.id} className="text-xs text-[#55635B] flex flex-wrap items-center justify-between gap-2 bg-[#F6F7F6] px-3 py-2 rounded-md">
                          <span>
                            <strong className="text-[#14241B] font-mono">v{s.versionNumber}</strong> — {s.diffSummary}
                          </span>
                          <span className="tabular-nums text-[11px]">{s.fetchedAt.slice(0, 10)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
