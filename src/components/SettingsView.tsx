import React, { useState } from 'react';
import { CheckCircle2, Plug, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { SupportedLanguage, SystemStatus, UserProfile } from '../shared/types';

interface SettingsViewProps {
  user: UserProfile;
  systemStatus: SystemStatus;
  onUserUpdated: (user: UserProfile, status: SystemStatus) => void;
}

export function SettingsView({ user, systemStatus, onUserUpdated }: SettingsViewProps) {
  const [fullName, setFullName] = useState(user.fullName);
  const [role, setRole] = useState(user.role);
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguage>(user.preferredLanguage);
  const [selectedModel, setSelectedModel] = useState(user.selectedModel || 'gemini-helium');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ user: UserProfile; status: SystemStatus }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, role, preferredLanguage, selectedModel }),
      });
      onUserUpdated(res.user, res.status);
      setNotice('Preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; latencyMs: number }>(
        '/api/settings/test-gemini',
        {
          method: 'POST',
          body: JSON.stringify({ model: selectedModel }),
        }
      );
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto workspace-scroll px-4 lg:px-8 py-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#14241B]">Settings &amp; Model Connection</h1>
          <p className="mt-1 text-xs text-[#55635B]">
            Choose your preferred language and Gemini model. Secret keys are managed safely on the server environment, never in the browser.
          </p>
        </div>

        {/* Connection Readiness Overview */}
        <section className="p-4 rounded-xl border border-[#DDE2DF] bg-[#F6F7F6] grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <p className="text-[#55635B]">Database &amp; Auth Mode</p>
            <p className="mt-1 font-semibold text-[#14241B]">
              {systemStatus.databaseMode === 'supabase'
                ? 'Live Supabase (PostgreSQL + pgvector)'
                : 'Local Sandbox Mode (no live Supabase keys)'}
            </p>
          </div>
          <div>
            <p className="text-[#55635B]">Gemini Server Connection</p>
            <p
              className={`mt-1 font-semibold ${
                systemStatus.geminiConfigured ? 'text-[#1D633A]' : 'text-[#945D00]'
              }`}
            >
              {systemStatus.geminiConfigured ? 'Configured on server' : 'Not configured (Local Search active)'}
            </p>
          </div>
          <div>
            <p className="text-[#55635B]">Private File Storage</p>
            <p className="mt-1 font-semibold text-[#14241B]">
              Enabled (expiring signed links)
            </p>
          </div>
          <div>
            <p className="text-[#55635B]">Configured Site URL</p>
            <p className="mt-1 font-mono text-[11px] text-[#283C31] truncate">{systemStatus.siteUrl}</p>
          </div>
        </section>

        <form onSubmit={handleSave} className="p-5 rounded-xl border border-[#DDE2DF] bg-white space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="set-name" className="block text-xs font-medium text-[#283C31] mb-1.5">
                Full name
              </label>
              <input
                id="set-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] text-[#14241B]"
              />
            </div>
            <div>
              <label htmlFor="set-role" className="block text-xs font-medium text-[#283C31] mb-1.5">
                Role
              </label>
              <select
                id="set-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserProfile['role'])}
                className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] text-[#14241B]"
              >
                <option value="lawyer">Lawyer / Advocate</option>
                <option value="student">Law Student</option>
                <option value="researcher">Legal Researcher</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="set-lang" className="block text-xs font-medium text-[#283C31] mb-1.5">
              Default research language
            </label>
            <select
              id="set-lang"
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value as SupportedLanguage)}
              className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] text-[#14241B]"
            >
              <option value="en">English (Indian legal style)</option>
              <option value="hi">Hindi (हिन्दी — exact English quotes preserved)</option>
              <option value="hinglish">Hinglish (Roman Hindi + English legal terms)</option>
            </select>
          </div>

          {/* Model discovery & selection */}
          <div className="space-y-2.5 pt-2 border-t border-[#EEF1EE]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#14241B]">Discovered Gemini Models</p>
              <button
                type="button"
                disabled={testing}
                onClick={handleTestConnection}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-[#C89B24] bg-[#FBF4DE] text-[#14241B] hover:bg-[#F3E4B3] cursor-pointer disabled:opacity-60"
              >
                <Plug className="w-3.5 h-3.5" />
                {testing ? 'Testing…' : 'Test connection'}
              </button>
            </div>

            <div className="space-y-2">
              {systemStatus.availableModels
                .filter((m) => m.tier !== 'specialized')
                .map((m) => (
                  <label
                    key={m.id}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      selectedModel === m.id
                        ? 'border-[#C89B24] bg-[#FBF4DE]/50'
                        : 'border-[#DDE2DF] hover:bg-[#F6F7F6]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="gemini-model"
                      checked={selectedModel === m.id}
                      onChange={() => setSelectedModel(m.id)}
                      className="mt-1 accent-[#1C3D2B]"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#14241B]">
                        {m.label} <span className="font-mono font-normal text-[#55635B]">({m.id})</span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#55635B]">{m.description}</p>
                    </div>
                  </label>
                ))}
            </div>

            {testResult && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                  testResult.ok
                    ? 'bg-[#E9F5EE] border-[#BBDAC6] text-[#1D633A]'
                    : 'bg-[#FBEAEA] border-[#E7B5B5] text-[#7D1D1E]'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>

          {error && <p className="text-xs text-[#9E2A2B]">{error}</p>}
          {notice && <p className="text-xs text-[#1D633A]">{notice}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#1C3D2B] hover:bg-[#142E20] text-white cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save preferences'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
