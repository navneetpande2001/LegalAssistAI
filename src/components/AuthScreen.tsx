import React, { useState } from 'react';
import { ArrowRight, BookOpen, CheckCircle2, FileCheck2, Lock, Scale, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { SystemStatus, UserProfile } from '../shared/types';

interface AuthScreenProps {
  systemStatus: SystemStatus | null;
  onAuthenticated: (user: UserProfile, status: SystemStatus) => void;
}

type AuthTab = 'login' | 'register' | 'reset';

export function AuthScreen({ systemStatus, onAuthenticated }: AuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'lawyer' | 'student' | 'researcher'>('lawyer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (tab === 'login') {
        const res = await apiFetch<{ user: UserProfile; status: SystemStatus }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthenticated(res.user, res.status);
      } else if (tab === 'register') {
        const res = await apiFetch<{
          user: UserProfile;
          status: SystemStatus;
          confirmationNote?: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, role }),
        });
        if (res.confirmationNote) setInfo(res.confirmationNote);
        onAuthenticated(res.user, res.status);
      } else {
        const res = await apiFetch<{ message: string }>('/api/auth/reset-request', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setInfo(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSampleAccess() {
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{ user: UserProfile; status: SystemStatus }>(
        '/api/auth/sample-session',
        { method: 'POST' }
      );
      onAuthenticated(res.user, res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open sample workspace.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F6F7F6] text-[#14241B] flex flex-col">
      {/* Clean single-row header */}
      <header className="w-full border-b border-[#DDE2DF] bg-white px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="w-8 h-8 rounded-md bg-[#1C3D2B] flex items-center justify-center text-[#D9AD31]">
            <Scale className="w-4 h-4" />
          </span>
          <span className="font-display text-lg font-semibold tracking-tight text-[#14241B] whitespace-nowrap">
            LegalAssist AI
          </span>
        </div>
        <div className="hidden sm:flex items-center gap-3 text-xs text-[#55635B] whitespace-nowrap">
          <span>India Legal Research</span>
          <span aria-hidden="true">·</span>
          <span>Private Case Isolation</span>
          <span aria-hidden="true">·</span>
          <span>Verified Citations</span>
        </div>
        <button
          type="button"
          onClick={handleSampleAccess}
          disabled={busy}
          className="px-4 py-2 text-xs font-semibold rounded-md bg-[#D9AD31] hover:bg-[#C89B24] text-[#14241B] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          Open Sample Case
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10 lg:py-16">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Left editorial value overview */}
          <section className="lg:col-span-7 flex flex-col justify-between bg-[#1C3D2B] text-white rounded-xl p-8 lg:p-11">
            <div>
              <p className="text-xs font-medium tracking-wide text-[#E5CD84] mb-4">
                Built for Indian advocates, researchers &amp; law students
              </p>
              <h1 className="font-display text-3xl lg:text-4xl font-semibold leading-tight tracking-tight text-white [text-wrap:balance]">
                Read every clause carefully. Cite only what the record proves.
              </h1>
              <p className="mt-5 text-sm lg:text-base leading-relaxed text-[#D8E1DC] max-w-xl">
                Upload agreements, noisy scans, legislation, judgments, or call transcripts into
                private case folders. Ask in English, Hindi, or Hinglish and click any reference to
                verify the exact page and quote.
              </p>
            </div>

            <div className="mt-10 pt-8 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-6">
              <div>
                <FileCheck2 className="w-5 h-5 text-[#D9AD31] mb-2.5" />
                <h2 className="text-sm font-semibold text-white">Verified quotes</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#C4D1C9]">
                  Every claim is checked on the server against exact source text before display.
                </p>
              </div>
              <div>
                <BookOpen className="w-5 h-5 text-[#D9AD31] mb-2.5" />
                <h2 className="text-sm font-semibold text-white">Scan-aware review</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#C4D1C9]">
                  Suppresses watermarks while keeping exceptions, blank prices, and unsigned alerts.
                </p>
              </div>
              <div>
                <ShieldCheck className="w-5 h-5 text-[#D9AD31] mb-2.5" />
                <h2 className="text-sm font-semibold text-white">Separate cases</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#C4D1C9]">
                  Strict membership checks isolate search, history, previews, and exports per user.
                </p>
              </div>
            </div>
          </section>

          {/* Right auth card */}
          <section className="lg:col-span-5 bg-white border border-[#DDE2DF] rounded-xl p-7 lg:p-8 flex flex-col justify-center">
            <div className="flex items-center gap-1 p-1 bg-[#F6F7F6] rounded-lg mb-6" role="tablist">
              {(
                [
                  { id: 'login', label: 'Sign in' },
                  { id: 'register', label: 'Create account' },
                  { id: 'reset', label: 'Reset' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => {
                    setTab(item.id);
                    setError('');
                    setInfo('');
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    tab === item.id
                      ? 'bg-white text-[#14241B] border border-[#DDE2DF]'
                      : 'text-[#55635B] hover:text-[#14241B]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <h2 className="font-display text-2xl font-semibold text-[#14241B]">
              {tab === 'login'
                ? 'Welcome back'
                : tab === 'register'
                ? 'Create your workspace'
                : 'Reset your password'}
            </h2>
            <p className="mt-1.5 text-xs text-[#55635B]">
              {systemStatus?.databaseMode === 'supabase'
                ? 'Protected with Supabase Auth & private case policies.'
                : 'Running in Local Sandbox mode (no live Supabase keys required to test).'}
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-lg bg-[#FBEAEA] border border-[#E7B5B5] text-xs text-[#7D1D1E]"
              >
                {error}
              </div>
            )}
            {info && (
              <div className="mt-4 p-3 rounded-lg bg-[#E9F5EE] border border-[#BBDAC6] text-xs text-[#1D633A] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{info}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {tab === 'register' && (
                <>
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium text-[#283C31] mb-1.5">
                      Full name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Adv. Priya Nair"
                      className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] bg-white text-[#14241B] focus:border-[#C89B24] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-role" className="block text-xs font-medium text-[#283C31] mb-1.5">
                      Primary use
                    </label>
                    <select
                      id="auth-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value as 'lawyer' | 'student' | 'researcher')}
                      className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] bg-white text-[#14241B] focus:border-[#C89B24] focus:outline-none"
                    >
                      <option value="lawyer">Practicing lawyer / advocate</option>
                      <option value="student">Law student / academic</option>
                      <option value="researcher">In-house legal researcher</option>
                    </select>
                  </div>
                </>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-[#283C31] mb-1.5">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@chambers.in"
                  autoComplete="email"
                  className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] bg-white text-[#14241B] focus:border-[#C89B24] focus:outline-none"
                />
              </div>

              {tab !== 'reset' && (
                <div>
                  <label htmlFor="auth-password" className="block text-xs font-medium text-[#283C31] mb-1.5">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={tab === 'register' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tab === 'register' ? 'At least 8 characters' : 'Enter password'}
                    autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                    className="w-full h-10 px-3 text-sm rounded-lg border border-[#C3CCC6] bg-white text-[#14241B] focus:border-[#C89B24] focus:outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 px-4 rounded-lg bg-[#1C3D2B] hover:bg-[#142E20] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                <span>
                  {busy
                    ? 'Please wait…'
                    : tab === 'login'
                    ? 'Sign in'
                    : tab === 'register'
                    ? 'Create account & load sample case'
                    : 'Send reset link'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-[#DDE2DF] flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleSampleAccess}
                disabled={busy}
                className="w-full h-10 px-4 rounded-lg bg-[#FBF4DE] hover:bg-[#F5E8C0] border border-[#E5CD84] text-[#14241B] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                Try fictional Indian sample case immediately
              </button>
              <p className="text-[11px] text-[#55635B] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Includes contradictory evidence, noisy scans, and unsigned addendum examples.</span>
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
