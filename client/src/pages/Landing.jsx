import { useState } from 'react';
import { Button, Card } from '../components/ui';
import { Icons } from '../components/ui/icons';
import { CreateExpeditionForm } from '../components/landing/CreateExpeditionForm';
import { JoinExpeditionForm } from '../components/landing/JoinExpeditionForm';

/**
 * First-run / pre-room screen. The user enters a name, then either creates a
 * new expedition or joins an existing one by code.
 *
 * Pure presentational — all async work (opening a PartyKit room, RPC-ing the
 * server) happens in App.jsx via `onCreate`/`onJoin` callbacks.
 */
export function Landing({
  defaultName = '',
  invitedCode = null,
  onCreate,
  onJoin,
  busy,
  error = null,
  online = true,
  onRetry,
  onDismissError,
  recentGames = [],
  onRejoin,
}) {
  // A shared `?room=XXXXXX` link drops straight into Join mode with the code
  // pre-filled. User only has to type their name. This screen stays mounted
  // while a create/join is in flight, so a failure keeps the form as filled.
  const [mode, setMode] = useState(invitedCode ? 'join' : null);

  return (
    <main className="min-h-dvh bg-surface px-6 pt-[max(24px,env(safe-area-inset-top))] pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-md flex-col gap-8 pt-8">
        <header className="text-center">
          <p className="text-xs font-bold tracking-[0.3em] text-on-surface/50">THE TACTILE NATURALIST EDITION</p>
          <h1 className="mt-2 text-5xl font-extrabold tracking-display text-primary">ClubCatan</h1>
          <p className="mt-2 text-sm text-on-surface-variant">Catan for your group, built for phones.</p>
        </header>

        {error ? (
          <div role="alert" className="flex items-start gap-3 rounded-xl border-l-4 border-secondary bg-surface-container px-4 py-3 text-on-surface">
            <p className="flex-1 text-sm font-semibold">{error.text}</p>
            {error.retry && online ? (
              <button
                type="button"
                onClick={onRetry}
                disabled={busy}
                className="min-h-[44px] shrink-0 rounded-full bg-secondary px-4 text-sm font-extrabold text-on-secondary disabled:opacity-40"
              >Retry</button>
            ) : null}
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss"
              className="-m-1 shrink-0 rounded-full p-3 text-on-surface-variant"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6l-12 12" />
              </svg>
            </button>
          </div>
        ) : null}

        {!online ? (
          <p role="status" className="rounded-xl bg-surface-container px-4 py-3 text-sm font-semibold text-on-surface-variant">
            You&rsquo;re offline. Creating or joining a game needs a connection.
          </p>
        ) : null}

        {mode === null && recentGames.length > 0 ? (
          <section aria-labelledby="your-games" className="flex flex-col gap-2">
            <h2 id="your-games" className="text-xs font-bold uppercase tracking-[0.25em] text-on-surface-variant">Your games</h2>
            {recentGames.map((g) => (
              <div key={g.code} className="flex items-center justify-between gap-3 rounded-xl bg-surface-low px-4 py-3">
                <div className="min-w-0">
                  <p className="text-base font-extrabold tracking-widest text-primary">{g.code}</p>
                  <p className="truncate text-sm text-on-surface-variant">as {g.name ?? 'you'}</p>
                </div>
                <Button onClick={() => onRejoin?.(g)} aria-label={`Rejoin ${g.code} as ${g.name ?? 'you'}`}>
                  Rejoin
                </Button>
              </div>
            ))}
          </section>
        ) : null}

        {mode === null ? (
          <div className="flex flex-col gap-3">
            <Button size="lg" icon={<Icons.Home size={18} />} onClick={() => setMode('create')}>
              Plan an Expedition
            </Button>
            <Button size="lg" variant="secondary" icon={<Icons.UserPlus size={18} />} onClick={() => setMode('join')}>
              Join One
            </Button>
          </div>
        ) : (
          <Card tone="low" className="flex flex-col gap-5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode(null)}
                aria-label="Back"
                className="rounded-full p-2 text-on-surface-variant hover:bg-surface-container"
              >
                <Icons.ArrowLeft size={18} />
              </button>
              <h2 className="text-xl font-bold text-on-surface">
                {mode === 'create' ? 'Plan an Expedition' : 'Join an Expedition'}
              </h2>
            </div>

            {mode === 'create' ? (
              <CreateExpeditionForm
                defaultName={defaultName}
                onCreate={onCreate}
                busy={busy}
                offline={!online}
              />
            ) : (
              <JoinExpeditionForm
                defaultName={defaultName}
                invitedCode={invitedCode}
                onJoin={onJoin}
                busy={busy}
                offline={!online}
              />
            )}
          </Card>
        )}
      </div>
      <AppVersion />
    </main>
  );
}

/** Which release this phone is running, linked to its notes on GitHub. */
function AppVersion() {
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
  const commit = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : 'dev';
  return (
    <footer className="mx-auto max-w-md py-6 text-center">
      <a
        href="https://github.com/piyushd1/clubcatan/releases"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="app-version"
        className="text-xs font-semibold text-on-surface-variant underline decoration-on-surface-variant/40 underline-offset-4"
      >
        v{version} · {commit}
      </a>
    </footer>
  );
}

export default Landing;
