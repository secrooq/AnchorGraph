import React, { useState } from 'react';
import { KeyRound, Loader2, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { api } from '../lib/api';
import type { AuthSessionState } from '../types';

interface AuthGateProps {
  setupRequired: boolean;
  firstRunClaimAllowed: boolean;
  envPasswordConfigured: boolean;
  isDark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (token: string, session: AuthSessionState) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  setupRequired,
  firstRunClaimAllowed,
  envPasswordConfigured,
  isDark,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [loginMethod, setLoginMethod] = useState<'password' | 'token'>('password');
  const [adminUserId, setAdminUserId] = useState('admin@workspace.local');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Admin password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.setupAdmin({ userId: adminUserId.trim(), password });
      onAuthenticated(res.token, res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize admin account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res =
        loginMethod === 'password'
          ? await api.login({ password })
          : await api.login({ apiToken: apiToken.trim() });
      onAuthenticated(res.token, res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="font-display text-lg font-bold tracking-tight">AnchorGraph</span>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Server-Enforced Scoped Memory
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {isDark ? 'Light' : 'Dark'}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-7">
          {setupRequired && !firstRunClaimAllowed ? (
            <>
              <div className="flex items-center gap-2 text-red-600 dark:text-red-400 mb-2">
                <Lock className="w-4 h-4" />
                <span className="text-xs font-mono font-semibold uppercase tracking-wider">
                  Production Admin Setup Locked
                </span>
              </div>
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                Server Environment Configuration Required
              </h1>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Unauthenticated first-run admin claim is disabled when <code className="font-mono">NODE_ENV=production</code>. Set <code className="font-mono">ANCHORGRAPH_ADMIN_PASSWORD</code> in your server environment, or explicitly opt in for initial setup with <code className="font-mono">ALLOW_FIRST_RUN_CLAIM=true</code> and remove it once claimed.
              </p>
            </>
          ) : setupRequired ? (
            <>
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 mb-2">
                <ShieldCheck className="w-4 h-4" />
                <span className="text-xs font-mono font-semibold uppercase tracking-wider">
                  First-Run Server Claim
                </span>
              </div>
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                Initialize AnchorGraph Admin
              </h1>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                All REST and MCP endpoints require server-verified Bearer tokens. Claim this instance once to store a salted <code className="font-mono">scrypt</code> password hash in SQLite, or set <code className="font-mono">ANCHORGRAPH_ADMIN_PASSWORD</code> in server env.
              </p>

              {error && (
                <div className="mt-4 p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSetup} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Admin Identity
                  </label>
                  <input
                    type="text"
                    required
                    value={adminUserId}
                    onChange={(e) => setAdminUserId(e.target.value)}
                    placeholder="admin@company.com"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Admin Password (min 8 characters)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Claim Admin Account &amp; Enter Workspace
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400 mb-2">
                <Lock className="w-4 h-4" />
                <span className="text-xs font-mono font-semibold uppercase tracking-wider">
                  Bearer Token Authentication
                </span>
              </div>
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                Sign in to AnchorGraph
              </h1>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Identity is derived strictly on the server from your authenticated session or scoped <code className="font-mono">ag_tok_*</code> token. Session credentials are kept in memory only.
              </p>

              <div className="mt-4 flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-md">
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod('password');
                    setError(null);
                  }}
                  className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                    loginMethod === 'password'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Admin Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod('token');
                    setError(null);
                  }}
                  className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                    loginMethod === 'token'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Scoped API Token
                </button>
              </div>

              {error && (
                <div className="mt-4 p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="mt-4 space-y-4">
                {loginMethod === 'password' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Admin Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder={
                        envPasswordConfigured
                          ? 'Configured via ANCHORGRAPH_ADMIN_PASSWORD'
                          : 'Enter claimed admin password'
                      }
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Personal Scoped API Token (<code className="font-mono">ag_tok_...</code>)
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="password"
                        required
                        value={apiToken}
                        onChange={(e) => setApiToken(e.target.value)}
                        placeholder="ag_tok_..."
                        className="w-full pl-9 pr-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Non-admin tokens can only view and modify memories bound to their own identity and org-shared invariants.
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Sign In
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
