import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../../context/AppContext';
import { KaizokuCatIcon } from '../kaizokuIcons';
import { SlidingPill } from '../ui/SlidingPill';

export function AuthModal() {
  const {
    authOpen,
    authTab,
    openAuth,
    closeAuth,
    signInFirebase,
    signUpFirebase,
    connectAniListToken,
  } = useApp();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAniListBox, setShowAniListBox] = useState(false);
  const [anilistToken, setAnilistToken] = useState('');

  if (!authOpen) return null;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.error('Please enter your email and password');
      return;
    }
    setBusy(true);
    try {
      if (authTab === 'signin') {
        await signInFirebase(email.trim(), password);
      } else {
        await signUpFirebase(email.trim(), password, displayName.trim());
      }
    } catch (err: any) {
      toast.error(err?.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const onConnectAniList = async () => {
    if (!anilistToken.trim()) {
      toast.error('Paste your AniList access token first');
      return;
    }
    setBusy(true);
    try {
      await connectAniListToken(anilistToken.trim());
      setShowAniListBox(false);
      closeAuth();
    } catch (err: any) {
      toast.error(err?.message || 'AniList connection failed');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="presentation"
      onClick={closeAuth}
      className="fixed inset-0 z-[105] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Authentication"
        data-placement="center"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="tv-dialog-glass tv-modal w-[min(480px,100%)] rounded-[var(--tv-radius-dialog)] p-6"
      >
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <KaizokuCatIcon className="size-6" />
            <span className="font-bold tracking-tight">Kaizoku Account</span>
          </div>
          <button
            type="button"
            onClick={closeAuth}
            aria-label="Close login modal"
            className="tv-control grid size-8 place-items-center rounded-full bg-secondary/80 hover:bg-accent cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <SlidingPill className="tv-segmented tv-compact-glass mb-5 w-full grid grid-cols-2">
          <button
            type="button"
            aria-pressed={authTab === 'signin'}
            onClick={() => openAuth('signin')}
          >
            Sign in
          </button>
          <button
            type="button"
            aria-pressed={authTab === 'register'}
            onClick={() => openAuth('register')}
          >
            Register
          </button>
        </SlidingPill>

        <form onSubmit={onSubmit} className="space-y-3.5">
          {authTab === 'register' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Zoro"
                className="h-11 w-full rounded-xl border border-border bg-secondary/60 px-3.5 text-sm outline-none focus:border-ring"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="h-11 w-full rounded-xl border border-border bg-secondary/60 px-3.5 text-sm outline-none focus:border-ring"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
              Password
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="h-11 w-full rounded-xl border border-border bg-secondary/60 pl-3.5 pr-10 text-sm outline-none focus:border-ring"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showPass ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="tv-control mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground cursor-pointer disabled:opacity-60"
          >
            {busy && <Loader2 className="size-4 animate-spin" />}
            <span>{authTab === 'signin' ? 'Sign in' : 'Create Account'}</span>
          </button>
        </form>

        <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
          <div className="h-px flex-1 bg-border" />
          <span>or</span>
          <div className="h-px flex-1 bg-border" />
        </div>

        {!showAniListBox ? (
          <button
            type="button"
            onClick={() => setShowAniListBox(true)}
            className="tv-control flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#02a9ff] text-sm font-semibold text-white hover:opacity-95 cursor-pointer"
          >
            <span className="font-extrabold">AL</span>
            <span>Continue with AniList</span>
          </button>
        ) : (
          <div className="space-y-2.5 rounded-2xl bg-secondary/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[0.6875rem] text-muted-foreground">
                Authorize on AniList, then paste the token or redirect URL below.
              </p>
              <a
                href="https://anilist.co/api/v2/oauth/authorize?client_id=20970&response_type=token"
                target="_blank"
                rel="noreferrer"
                className="shrink-0 rounded-full bg-[#02a9ff] px-3 py-1 text-[0.6875rem] font-semibold text-white"
              >
                Get Token
              </a>
            </div>
            <input
              type="text"
              value={anilistToken}
              onChange={(e) => setAnilistToken(e.target.value)}
              placeholder="Paste AniList token or redirect URL..."
              className="h-10 w-full rounded-xl border border-border bg-background/60 px-3 text-xs outline-none focus:border-ring"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onConnectAniList}
                disabled={busy}
                className="tv-control flex-1 rounded-full bg-[#02a9ff] py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Connect
              </button>
              <button
                type="button"
                onClick={() => setShowAniListBox(false)}
                className="tv-control rounded-full bg-secondary px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <p className="mt-4 text-center text-[0.6875rem] text-muted-foreground">
          Use all Kaizoku features with AniList or Kaizoku Cloud — watchlist, progress sync, comments, reactions &amp; profile.
        </p>
      </div>
    </div>,
    document.body
  );
}
