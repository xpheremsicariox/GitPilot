import React, { useState } from 'react';
import {
  Smartphone,
  Download,
  WifiOff,
  X,
  Share2,
  Check,
  Copy,
  ExternalLink,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

function getAppShareUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URL('./', window.location.href).href;
  } catch {
    return `${window.location.origin}/`;
  }
}

export function ShareAppButton({ compact = false }: { compact?: boolean }) {
  const [feedback, setFeedback] = useState<'idle' | 'copied' | 'shared'>('idle');
  const [showShareSheet, setShowShareSheet] = useState(false);

  const shareUrl = getAppShareUrl();

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'GitPilot — by Pherem Sicario',
          text: 'Check out GitPilot, my mobile GitHub workflow & code builder app.',
          url: shareUrl,
        });
        setFeedback('shared');
        window.setTimeout(() => setFeedback('idle'), 2200);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Native share unavailable/blocked in iframe — fall through to copy + share sheet
      }
    }

    const copied = await copyTextReliable(shareUrl);
    if (copied) {
      setFeedback('copied');
      window.setTimeout(() => setFeedback('idle'), 2400);
    } else {
      setShowShareSheet(true);
    }
  };

  const handleCopyInsideSheet = async () => {
    const copied = await copyTextReliable(shareUrl);
    if (copied) {
      setFeedback('copied');
      window.setTimeout(() => setFeedback('idle'), 2400);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleShare}
        className={`inline-flex items-center justify-center gap-1.5 rounded-md border transition-colors whitespace-nowrap shrink-0 ${
          compact
            ? 'min-h-[36px] px-2.5 py-1 bg-[#0B111B] border-slate-800 hover:border-sky-500/60 text-[11px] sm:text-xs font-medium text-slate-200 hover:text-sky-300'
            : 'min-h-[40px] w-full sm:w-auto px-3.5 py-2 bg-[#0B111B] border-slate-700 hover:border-sky-500/60 text-xs font-medium text-slate-200 hover:text-sky-300'
        }`}
        title="Share GitPilot app link"
      >
        {feedback !== 'idle' ? (
          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        ) : (
          <Share2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        )}
        <span>
          {feedback === 'copied'
            ? 'Link Copied'
            : feedback === 'shared'
              ? 'Shared'
              : 'Share'}
        </span>
      </button>

      {showShareSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-4"
          onClick={() => setShowShareSheet(false)}
        >
          <div
            className="w-full max-w-sm bg-[#111827] border border-slate-700 rounded-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-100">
                Share GitPilot
              </h3>
              <button
                type="button"
                onClick={() => setShowShareSheet(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-100"
                aria-label="Close share dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Copy this link to open GitPilot on your phone or send it to others:
            </p>

            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 bg-[#0B111B] border border-slate-700 rounded-md px-2.5 py-2 text-xs font-mono text-sky-300 focus:outline-none focus:border-sky-400"
              />
              <button
                type="button"
                onClick={handleCopyInsideSheet}
                className="min-h-[38px] px-3 rounded-md bg-sky-400 text-slate-950 text-xs font-semibold hover:bg-sky-300 inline-flex items-center gap-1.5 shrink-0"
              >
                {feedback === 'copied' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, isDuckDuckGo, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (isInstalled) {
    return null;
  }

  const appUrl = getAppShareUrl();

  const handlePress = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    const ok = await copyTextReliable(appUrl);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handlePress}
        className={`inline-flex items-center justify-center gap-2 min-h-[40px] rounded-md border transition-colors whitespace-nowrap shrink-0 text-xs font-medium ${
          isInstallable
            ? 'border-sky-400 bg-sky-400 text-slate-950 font-semibold hover:bg-sky-300'
            : 'border-slate-700 bg-[#0B111B] text-slate-200 hover:border-sky-500/60 hover:text-sky-300'
        } ${compact ? 'px-3 py-1.5' : 'w-full sm:w-auto px-3.5 py-2'}`}
      >
        {isInstallable ? (
          <Download className="w-3.5 h-3.5" />
        ) : (
          <Smartphone className="w-3.5 h-3.5 text-sky-400" />
        )}
        <span>{isInstallable ? 'Install on Phone' : 'Save to Home Screen'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm bg-[#111827] border border-slate-700 rounded-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-100">
                Save GitPilot to Home Screen
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-100"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 space-y-2.5 text-xs text-amber-200">
                <p className="leading-relaxed">
                  Phones block installing an app while it is open inside a preview window. Open GitPilot in its own browser tab first:
                </p>
                <div className="flex items-center gap-2">
                  <a
                    href={appUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-400 text-slate-950 font-semibold hover:bg-sky-300 px-3"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Full App
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="min-h-[38px] px-3 rounded-md border border-slate-700 bg-[#0B111B] text-slate-200 hover:text-sky-300 inline-flex items-center gap-1.5"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {isIOS ? (
              <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside leading-relaxed">
                <li>
                  Open the full app link in <span className="font-semibold text-slate-100">Safari</span> on your iPhone.
                </li>
                <li>
                  Tap the <span className="font-semibold text-slate-100">Share</span> icon at the bottom bar.
                </li>
                <li>
                  Tap <span className="font-semibold text-slate-100">Add to Home Screen</span>, then tap <span className="font-semibold text-slate-100">Add</span>.
                </li>
              </ol>
            ) : isDuckDuckGo ? (
              <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside leading-relaxed">
                <li>
                  In <span className="font-semibold text-slate-100">DuckDuckGo</span>, tap the menu (<span className="font-mono text-slate-100">≡</span> or <span className="font-mono text-slate-100">⋮</span>) in the top right.
                </li>
                <li>
                  Tap <span className="font-semibold text-slate-100">Add to Home</span>.
                </li>
                <li>
                  For full offline app install, open the link in <span className="font-semibold text-slate-100">Chrome</span> and tap <span className="font-semibold text-slate-100">Install app</span>.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside leading-relaxed">
                <li>
                  Open the full app link in <span className="font-semibold text-slate-100">Chrome</span> (or Edge) on your phone.
                </li>
                <li>
                  Tap the browser menu (<span className="font-mono text-slate-100">⋮</span>) in the top right.
                </li>
                <li>
                  Tap <span className="font-semibold text-slate-100">Install app</span> or <span className="font-semibold text-slate-100">Add to Home screen</span>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[42px] rounded-md bg-slate-800 text-slate-100 text-xs font-semibold hover:bg-slate-700 transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:right-auto z-50 flex items-center gap-2 rounded-md bg-amber-500/95 px-3.5 py-2 text-xs font-medium text-slate-950 shadow-lg">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Offline — Drafts stay saved on your phone. Reconnect to push to GitHub.</span>
    </div>
  );
}
