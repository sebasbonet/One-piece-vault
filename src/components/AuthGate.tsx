import { useState } from 'react';
import { Compass, Layers, Search, ShieldCheck, Smartphone } from 'lucide-react';
import { FIREBASE_PROJECT_ID, signInWithGoogle } from '../firebase';

interface AuthGateProps {
  authError: string | null;
  onClearError: () => void;
}

export function AuthGate({ authError, onClearError }: AuthGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const displayedError = localError || authError;

  const handleSignIn = async (preferRedirect: boolean) => {
    setSigningIn(true);
    setLocalError(null);
    onClearError();
    try {
      await signInWithGoogle(preferRedirect);
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setLocalError('Sign-in popup was closed. Try again or use redirect sign-in below.');
      } else if (code === 'auth/unauthorized-domain') {
        setLocalError(
          `This domain (${window.location.hostname}) is not yet in Firebase Authorized Domains for project ${FIREBASE_PROJECT_ID}. Add it in Firebase Console → Authentication → Settings → Authorized domains.`,
        );
      } else {
        setLocalError(
          error instanceof Error ? error.message : 'Unable to sign in with Google right now.',
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center bg-[#F7F8FA] dark:bg-[#0B101B] px-5 py-10">
      <div className="w-full max-w-4xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left editorial intro */}
        <div className="lg:col-span-7 space-y-6">
          <div className="flex items-center gap-2.5 text-[#C81E2B]">
            <Compass className="w-6 h-6 shrink-0" />
            <span className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
              Grand Line Vault
            </span>
          </div>

          <h1
            className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            Your One Piece TCG binder and meta decks, synced everywhere.
          </h1>

          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Sign in with the exact same Google account used in your Android app to manage live card
            quantities, look up OPTCG market prices, check deck ownership gaps, and export your
            collection to CSV from iPhone Safari or desktop.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Layers className="w-4 h-4 text-[#C81E2B]" />
                <span>Live Binder Sync</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Real-time card counts, parallel art tracking, and valuation synced with Android.
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Search className="w-4 h-4 text-[#C81E2B]" />
                <span>OPTCG Price Lookup</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Search by code or name to auto-fill stats, artwork, and market USD pricing.
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Smartphone className="w-4 h-4 text-[#C81E2B]" />
                <span>Deck Gap Analysis</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Cross-reference saved decks against owned cards to see exact missing copies.
              </p>
            </div>
          </div>
        </div>

        {/* Right sign-in panel */}
        <div className="lg:col-span-5">
          <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="space-y-1.5">
              <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                Sign in to your vault
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Use your Google account to access your private Firestore collection and saved decks.
              </p>
            </div>

            {displayedError && (
              <div
                role="alert"
                className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 leading-relaxed"
              >
                {displayedError}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => handleSignIn(false)}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2.5 transition-all disabled:opacity-60 whitespace-nowrap"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.49-1.74 4.37-5.27 4.37-3.17 0-5.76-2.63-5.76-5.89s2.59-5.89 5.76-5.89c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.08 14.69 3.2 12.17 3.2 7.15 3.2 3.1 7.25 3.1 12.27s4.05 9.07 9.07 9.07c5.23 0 8.71-3.68 8.71-8.87 0-.6-.06-1.05-.13-1.37z"
                  />
                </svg>
                <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
              </button>

              <button
                type="button"
                disabled={signingIn}
                onClick={() => handleSignIn(true)}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800/80 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                Sign in via page redirect (iPhone Safari fallback)
              </button>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-start gap-2.5 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Connected to project <span className="font-mono">{FIREBASE_PROJECT_ID}</span>. All
                reads and writes are scoped strictly to your signed-in account.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
