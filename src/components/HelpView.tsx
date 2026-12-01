import React from 'react';
import {
  Rocket,
  FolderGit2,
  UploadCloud,
  KeyRound,
  ShieldCheck,
  ExternalLink,
  Smartphone,
  ArrowRight,
} from 'lucide-react';
import { PWAInstallButton, ShareAppButton } from './PWAInstallButton';

interface HelpViewProps {
  onNavigate: (tab: 'workflow' | 'repo' | 'build') => void;
}

const CLASSIC_TOKEN_URL =
  'https://github.com/settings/tokens/new?scopes=repo,workflow&description=GitPilot';

const TAB_GUIDES: Array<{
  id: 'workflow' | 'repo' | 'build';
  title: string;
  subtitle: string;
  explanation: string;
  actionLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'workflow',
    title: 'Workflow',
    subtitle: 'Connect GitHub, send code & run builds',
    explanation:
      'Paste your Classic GitHub Token, pick or create a repository, send your staged build files to GitHub, trigger any GitHub Actions workflow, and download finished .zip build outputs.',
    actionLabel: 'Open Workflow',
    icon: Rocket,
  },
  {
    id: 'repo',
    title: 'Repo',
    subtitle: 'Create folders, upload, edit & delete live GitHub files',
    explanation:
      'Open any folder inside your GitHub repository, create folders like libs or SC in one tap, upload files straight into a folder, run Code Checker, commit edits, or delete old files.',
    actionLabel: 'Open Repo',
    icon: FolderGit2,
  },
  {
    id: 'build',
    title: 'Build',
    subtitle: 'Create folders, drop files, auto-scan & send to build',
    explanation:
      'Create folders (like libs, SC, src, or UI), tap a folder to drop or pick files inside, auto-scan every uploaded file for errors with Scan All with AI fixes, and send the whole folder tree straight to your repo build.',
    actionLabel: 'Open Build',
    icon: UploadCloud,
  },
];

export function HelpView({ onNavigate }: HelpViewProps) {
  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h1 className="text-lg sm:text-xl font-semibold text-slate-100">
          How GitPilot Works
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
          A quick plain-English guide to every tab and how to check and send code to your GitHub workflow from your phone.
        </p>
      </div>

      {/* 4-Step Phone Quick Start */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100">
            Quick Start on Your Phone (4 Easy Steps)
          </h2>
          <a
            href={CLASSIC_TOKEN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 transition-colors whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Get Classic Token
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <ol className="divide-y divide-slate-800/80 border-t border-slate-800 text-xs">
          <li className="py-3 flex items-start gap-3">
            <span className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-300 font-mono font-semibold flex items-center justify-center shrink-0">
              1
            </span>
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-slate-100">
                Create a Classic GitHub Token
              </div>
              <p className="text-slate-400 leading-relaxed">
                Tap <span className="text-sky-300 font-medium">Get Classic Token</span> above. GitHub opens with{' '}
                <span className="font-mono text-slate-200">repo</span> and{' '}
                <span className="font-mono text-slate-200">workflow</span> already checked. Scroll down, tap{' '}
                <span className="text-slate-200 font-medium">Generate token</span>, copy the{' '}
                <span className="font-mono text-slate-200">ghp_...</span> key, and paste it on the{' '}
                <span className="text-slate-200 font-medium">Workflow</span> tab. Your token stays in session memory only.
              </p>
            </div>
          </li>

          <li className="py-3 flex items-start gap-3">
            <span className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-300 font-mono font-semibold flex items-center justify-center shrink-0">
              2
            </span>
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-slate-100">
                Create Folders &amp; Drop Files in Build
              </div>
              <p className="text-slate-400 leading-relaxed">
                Open the <span className="text-slate-200 font-medium">Build</span> tab, tap a quick folder like{' '}
                <span className="font-mono text-amber-300">libs</span> or{' '}
                <span className="font-mono text-amber-300">SC</span> (or type any folder name), then pick or drop your files inside. GitPilot automatically scans every uploaded text file right away for errors.
              </p>
            </div>
          </li>

          <li className="py-3 flex items-start gap-3">
            <span className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-300 font-mono font-semibold flex items-center justify-center shrink-0">
              3
            </span>
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-slate-100">
                Scan All with AI &amp; Apply 1-Tap Fixes
              </div>
              <p className="text-slate-400 leading-relaxed">
                Tap <span className="text-sky-300 font-medium">Scan All with AI</span> to check every uploaded file for deeper bugs and better alternatives, then tap{' '}
                <span className="text-slate-200 font-medium">Apply Suggested Fix</span> (with instant Undo anytime before sending).
              </p>
            </div>
          </li>

          <li className="pt-3 flex items-start gap-3">
            <span className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-300 font-mono font-semibold flex items-center justify-center shrink-0">
              4
            </span>
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-slate-100">
                Send to Workflow &amp; Download Compiled Artifacts
              </div>
              <p className="text-slate-400 leading-relaxed">
                Tap <span className="text-slate-200 font-medium">Send to Workflow</span> from{' '}
                <span className="text-slate-200 font-medium">Build</span> or{' '}
                <span className="text-slate-200 font-medium">Workflow</span>. If any errors remain, GitPilot warns you with a 1-tap fix option while still letting you send whenever you want.
              </p>
            </div>
          </li>
        </ol>
      </section>

      {/* What Each Tab Does */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold text-slate-100 px-0.5">
          What Each Tab Is For
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {TAB_GUIDES.map((tab) => {
            const Icon = tab.icon;
            return (
              <div
                key={tab.id}
                className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Icon className="w-4 h-4 text-sky-400 shrink-0" />
                    <h3 className="text-sm font-semibold text-slate-100">{tab.title}</h3>
                  </div>
                  <div className="text-[11px] text-slate-400">{tab.subtitle}</div>
                  <p className="text-xs text-slate-300 leading-relaxed">{tab.explanation}</p>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => onNavigate(tab.id)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400 hover:text-sky-300 transition-colors"
                  >
                    {tab.actionLabel}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Install & Share App */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-sky-400" />
            Install or Share GitPilot
          </div>
          <p className="text-xs text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            Your GitHub token stays in memory only — never written to disk or shared with others.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <PWAInstallButton />
          <ShareAppButton />
        </div>
      </section>

      {/* Ownership & Copyright */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-4 space-y-1">
        <div className="text-xs font-semibold text-slate-100">
          Ownership &amp; Copyright
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          <span className="text-slate-200 font-medium">GitPilot</span> is created and owned by{' '}
          <span className="text-sky-300 font-semibold">Pherem Sicario</span>. © 2026 Pherem Sicario — All Rights Reserved. Unauthorized copying, redistribution, or claiming authorship is prohibited.
        </p>
      </section>
    </div>
  );
}
