import { useEffect, useState } from 'react';

const DISMISS_KEY = 'pwa:installHintDismissed';
const IOS_RE = /iPhone|iPad|iPod/i;

/** iPadOS 13+ reports itself as a Mac; a touch screen gives it away. */
function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  if (IOS_RE.test(navigator.userAgent)) return true;
  return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
}

/** Add to Home Screen only exists in Safari on iOS (other iOS browsers can't). */
function isIOSSafari() {
  const ua = navigator.userAgent;
  return /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|YaBrowser|DuckDuckGo/.test(ua);
}

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

/**
 * Shows an "Install ClubCatan" affordance:
 *
 *  - Android/Chromium: captures `beforeinstallprompt`, renders a primary
 *    button that calls `event.prompt()`.
 *  - iOS Safari: no `beforeinstallprompt` exists. We UA-sniff and render
 *    a tooltip showing how to use the Share sheet -> "Add to Home Screen".
 *
 * Dismiss is sticky (localStorage). Hidden entirely once the app is running
 * standalone.
 */
export default function PWAInstallHint() {
  const [prompt, setPrompt] = useState(null); // BeforeInstallPromptEvent | null
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });
  const [standalone, setStandalone] = useState(() => {
    try { return isStandalone(); } catch { return false; }
  });

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setPrompt(e);
    };
    const onInstalled = () => {
      setPrompt(null);
      setStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (standalone || dismissed) return null;

  const isIOS = isIOSDevice();

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch {}
    setDismissed(true);
  };

  const install = async () => {
    if (!prompt) return;
    prompt.prompt();
    try { await prompt.userChoice; } catch {}
    setPrompt(null);
  };

  if (prompt) {
    return (
      <InstallCard
        title="Install ClubCatan"
        body="Full-screen, launches like an app. Add it before joining a game."
        primary={{ label: 'Install', onClick: install }}
        onDismiss={dismiss}
      />
    );
  }

  if (isIOS && !isIOSSafari()) {
    return (
      <InstallCard
        title="Add ClubCatan to your Home Screen"
        body="Open this page in Safari to add it. Other iPhone browsers can't install web apps."
        onDismiss={dismiss}
      />
    );
  }

  if (isIOS) {
    return (
      <InstallCard
        title="Add ClubCatan to your Home Screen"
        body={
          <>
            Tap <ShareIcon /> <b>Share</b>, then choose <b>"Add to Home Screen"</b>.
            Launches full-screen. Add it before joining a game: the installed app
            keeps its own storage, so a game joined in Safari won't carry over.
          </>
        }
        onDismiss={dismiss}
      />
    );
  }

  return null;
}

function InstallCard({ title, body, primary, onDismiss }) {
  return (
    <div
      role="dialog"
      aria-labelledby="pwa-install-title"
      className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-xl bg-surface/95 backdrop-blur-xl shadow-ambient ring-1 ring-outline-variant/60 p-4 flex items-start gap-3"
    >
      <div className="flex-1 min-w-0">
        <h2 id="pwa-install-title" className="text-sm font-semibold text-on-surface">
          {title}
        </h2>
        <p className="text-sm text-on-surface-variant mt-1 leading-snug">{body}</p>
        {primary && (
          <button
            type="button"
            onClick={primary.onClick}
            className="mt-3 inline-flex items-center justify-center rounded-full bg-primary text-surface px-4 py-1.5 text-sm font-semibold hover:bg-primary-container transition-colors"
          >
            {primary.label}
          </button>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="shrink-0 rounded-full p-3 -m-1.5 text-on-surface-variant hover:bg-surface-container"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M6 6l12 12M18 6l-12 12"/>
        </svg>
      </button>
    </div>
  );
}

function ShareIcon() {
  return (
    <svg
      aria-hidden="true"
      className="inline-block align-text-bottom mx-0.5"
      width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    >
      <path d="M12 3v13" />
      <path d="M7 8l5-5 5 5" />
      <rect x="4" y="14" width="16" height="7" rx="2" />
    </svg>
  );
}
