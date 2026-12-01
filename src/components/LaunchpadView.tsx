import React, { useState } from 'react';
import {
  Rocket,
  Play,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Trash2,
  GitBranch,
  Download,
  FolderPlus,
  ListFilter,
  FolderArchive,
  Eye,
  Copy,
  Check,
  X,
  Sparkles,
  Wand2,
  Undo2,
  Loader2,
  Search,
  RotateCw,
} from 'lucide-react';
import type {
  DroppedProjectFile,
  GitHubArtifact,
  GitHubDeployStep,
  GitHubReleaseSummary,
  GitHubRepoSummary,
  GitHubWorkflowInfo,
  GitHubWorkflowJob,
  GitHubWorkflowRun,
  RepoVerifyResult,
  StagedCodeCheckSummary,
} from '../types/builder';
import { exportDroppedFilesAsZip } from '../lib/zipTools';
import { LiveActionsCard, type UnifiedDownloadItem } from './LiveActionsTracker';

interface LaunchpadViewProps {
  workspaceLabel: string;
  droppedFiles: DroppedProjectFile[];
  onDeleteDroppedFile: (id: string) => void;
  onGoToRepo: () => void;
  repoOwner: string;
  repoName: string;
  repoBranch: string;
  onUpdateRepo: (patch: { owner?: string; repo?: string; branch?: string }) => void;
  oneTimeToken: string;
  onChangeToken: (val: string) => void;
  autoClearToken: boolean;
  onToggleAutoClear: (val: boolean) => void;
  hasServerToken: boolean;
  githubUserLogin: string;
  userRepos: GitHubRepoSummary[];
  isLoadingRepos: boolean;
  isCreatingRepo: boolean;
  onLoadRepos: () => void;
  onCreateRepo: (name: string, isPrivate: boolean) => Promise<void>;
  workflows: GitHubWorkflowInfo[];
  selectedWorkflowId: string;
  onSelectWorkflowId: (id: string) => void;
  isLoadingWorkflows: boolean;
  onLoadWorkflows: () => void;
  verifyResult: RepoVerifyResult | null;
  deploySteps: GitHubDeployStep[];
  runs: GitHubWorkflowRun[];
  trackedRun: GitHubWorkflowRun | null;
  latestRelease: GitHubReleaseSummary | null;
  latestJobs: GitHubWorkflowJob[];
  trackedCommitSha: string | null;
  isWatchingForRun: boolean;
  isLoadingJobs: boolean;
  isRerunning: boolean;
  downloadingKey: string | null;
  actionsUrl: string | null;
  statusMessage: string | null;
  errorMessage: string | null;
  isVerifying: boolean;
  isDeploying: boolean;
  isDispatching: boolean;
  isLoadingRuns: boolean;
  isPolling: boolean;
  stagedCheckSummary: StagedCodeCheckSummary;
  undoableFixCount: number;
  isBatchScanning: boolean;
  batchScanProgress: { done: number; total: number } | null;
  batchScanError: string | null;
  onScanAllFiles: () => Promise<void>;
  onApplyAllAiFixes: () => void;
  onUndoAllFixes: () => void;
  onVerifyRepo: () => void;
  onPushFiles: (commitMessage: string, triggerWorkflow: boolean, workflowId?: string) => void;
  onDispatchWorkflow: (workflowId: string) => void;
  onRerunRun: (runId: number) => Promise<void>;
  onRefreshRuns: () => void;
  onDownloadArtifact: (artifact: GitHubArtifact) => Promise<void>;
  onDownloadItem: (item: UnifiedDownloadItem) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function LaunchpadView({
  workspaceLabel,
  droppedFiles,
  onDeleteDroppedFile,
  onGoToRepo,
  repoOwner,
  repoName,
  repoBranch,
  onUpdateRepo,
  oneTimeToken,
  onChangeToken,
  autoClearToken,
  onToggleAutoClear,
  hasServerToken,
  githubUserLogin,
  userRepos,
  isLoadingRepos,
  isCreatingRepo,
  onLoadRepos,
  onCreateRepo,
  workflows,
  selectedWorkflowId,
  onSelectWorkflowId,
  isLoadingWorkflows,
  onLoadWorkflows,
  verifyResult,
  deploySteps,
  runs,
  trackedRun,
  latestRelease,
  latestJobs,
  trackedCommitSha,
  isWatchingForRun,
  isLoadingJobs,
  isRerunning,
  downloadingKey,
  actionsUrl,
  statusMessage,
  errorMessage,
  isVerifying,
  isDeploying,
  isDispatching,
  isLoadingRuns,
  isPolling,
  stagedCheckSummary,
  undoableFixCount,
  isBatchScanning,
  batchScanProgress,
  batchScanError,
  onScanAllFiles,
  onApplyAllAiFixes,
  onUndoAllFixes,
  onVerifyRepo,
  onPushFiles,
  onDispatchWorkflow,
  onRerunRun,
  onRefreshRuns,
  onDownloadArtifact,
  onDownloadItem,
}: LaunchpadViewProps) {
  const [commitMessage, setCommitMessage] = useState('Send updates from GitPilot');
  const [triggerOnPush, setTriggerOnPush] = useState(true);
  const [downloadingArtifactId, setDownloadingArtifactId] = useState<number | null>(null);
  const [inspectFile, setInspectFile] = useState<DroppedProjectFile | null>(null);
  const [copiedInspect, setCopiedInspect] = useState(false);

  const [repoSearch, setRepoSearch] = useState('');
  const [showCreateRepo, setShowCreateRepo] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const filteredRepos = repoSearch.trim()
    ? userRepos.filter((r) =>
        r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase())
      )
    : userRepos;

  const hasValidRepo = repoOwner.trim().length > 0 && repoName.trim().length > 0;
  const hasAnyAuth = oneTimeToken.trim().length >= 10 || hasServerToken;
  const hasStagedErrors = stagedCheckSummary.totalErrors > 0;
  const hasFixableFiles = stagedCheckSummary.fixableFiles.length > 0;

  const selectedWorkflow = workflows.find(
    (w) => String(w.id) === selectedWorkflowId || w.fileName === selectedWorkflowId
  );
  const activeWorkflowId = selectedWorkflow
    ? String(selectedWorkflow.id)
    : workflows[0]
    ? String(workflows[0].id)
    : '';
  const activeWorkflowFile = selectedWorkflow?.fileName ?? workflows[0]?.fileName ?? '';

  const handleArtifactClick = async (artifact: GitHubArtifact) => {
    setDownloadingArtifactId(artifact.id);
    try {
      await onDownloadArtifact(artifact);
    } finally {
      setDownloadingArtifactId(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    await onCreateRepo(newRepoName.trim(), newRepoPrivate);
    setNewRepoName('');
    setShowCreateRepo(false);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Compact Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold text-slate-100">
            GitHub Workflow Launcher
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5 truncate">
            {hasValidRepo ? (
              <>
                Target:{' '}
                <span className="font-mono text-sky-300 font-medium">
                  {repoOwner}/{repoName}
                </span>{' '}
                · <span className="font-mono text-slate-300">{repoBranch || 'main'}</span>
                {droppedFiles.length > 0 ? ` · ${droppedFiles.length} build files` : ''}
                {workflows.length > 0
                  ? ` · ${workflows.length} workflow${workflows.length === 1 ? '' : 's'}`
                  : ''}
              </>
            ) : (
              <>
                Workspace: <span className="text-slate-200 font-medium">{workspaceLabel}</span> ·
                Connect a repo below to send code and run workflows
              </>
            )}
          </p>
        </div>

        {droppedFiles.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isExportingZip}
              onClick={async () => {
                setIsExportingZip(true);
                try {
                  await exportDroppedFilesAsZip(
                    droppedFiles,
                    repoName || workspaceLabel || 'gitpilot-build'
                  );
                } finally {
                  setIsExportingZip(false);
                }
              }}
              className="min-h-[40px] inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-[#111827] border border-slate-800 rounded-md hover:border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FolderArchive className="w-4 h-4 text-amber-400" />
              {isExportingZip ? 'Zipping...' : 'Download .zip'}
            </button>
          </div>
        )}
      </div>

      {/* 4-Column Live Console Summary Strip (Compact 2x2 on cellphones, no redundant Drop links) */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-800">
        <div className="px-3 sm:px-4 py-2.5 sm:py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-400">Repository</div>
          <div className="text-xs font-mono font-semibold text-slate-100 truncate">
            {hasValidRepo ? `${repoOwner}/${repoName}` : 'Not linked'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 truncate">
            Branch: {repoBranch || 'main'}
          </div>
        </div>

        <div className="px-3 sm:px-4 py-2.5 sm:py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-400">GitHub Auth</div>
          <div
            className={`text-xs font-semibold truncate ${
              hasAnyAuth ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {oneTimeToken.trim().length >= 10
              ? 'Session token active'
              : hasServerToken
              ? 'Server token ready'
              : 'Token required'}
          </div>
          <div className="text-[11px] text-slate-500 truncate">Memory-only session</div>
        </div>

        <div className="px-3 sm:px-4 py-2.5 sm:py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-400">Workflows</div>
          <div className="text-xs font-mono font-semibold text-sky-300 tabular-nums truncate">
            {workflows.length} detected
          </div>
          <div className="text-[11px] font-mono text-slate-500 truncate">
            {activeWorkflowFile || '.github/workflows/*'}
          </div>
        </div>

        <div className="px-3 sm:px-4 py-2.5 sm:py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-400">Build Check</div>
          <div
            className={`text-xs font-mono font-semibold tabular-nums truncate ${
              hasStagedErrors
                ? 'text-red-400'
                : droppedFiles.length > 0
                ? 'text-emerald-400'
                : 'text-slate-300'
            }`}
          >
            {droppedFiles.length === 0
              ? '0 files staged'
              : hasStagedErrors
              ? `${stagedCheckSummary.totalErrors} ${stagedCheckSummary.totalErrors === 1 ? 'error' : 'errors'}`
              : `${droppedFiles.length} ${droppedFiles.length === 1 ? 'file' : 'files'} clean`}
          </div>
          <div className="text-[11px] text-slate-500 truncate">
            {droppedFiles.length === 0 ? 'Add code in Build tab' : 'Auto-scanned for workflow'}
          </div>
        </div>
      </div>

      {/* Pinned Live GitHub Actions Status & One-Tap Release Zip Downloader */}
      <LiveActionsCard
        trackedRun={trackedRun}
        latestRelease={latestRelease}
        jobs={latestJobs}
        isWatchingForRun={isWatchingForRun}
        isPolling={isPolling}
        isLoadingJobs={isLoadingJobs}
        isRerunning={isRerunning}
        downloadingKey={downloadingKey}
        trackedCommitSha={trackedCommitSha}
        hasAnyAuth={hasAnyAuth}
        onDownloadItem={onDownloadItem}
        onRerunRun={onRerunRun}
        onRefresh={onRefreshRuns}
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Left 7 columns: 3-Step Workflow Launcher */}
        <section className="xl:col-span-7 bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 space-y-4 sm:space-y-5">
          {/* Step 1: Classic GitHub Token */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-400" />
                1. GitHub Classic Token
              </h2>
              <div className="flex items-center gap-2.5">
                {hasServerToken && (
                  <span className="text-xs font-medium text-emerald-400">
                    Server ready
                  </span>
                )}
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=GitPilot"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 text-xs font-semibold text-sky-300 bg-sky-500/10 border border-sky-500/35 rounded-md hover:bg-sky-500/20 transition-colors whitespace-nowrap"
                >
                  Get Classic Token
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Need a token? Tap <span className="text-sky-300 font-medium">Get Classic Token</span> — GitHub opens with{' '}
              <span className="font-mono text-slate-300">repo</span> &amp;{' '}
              <span className="font-mono text-slate-300">workflow</span> pre-checked. Tap Generate token and paste{' '}
              <span className="font-mono text-slate-300">ghp_...</span> below.
            </p>

            <div className="flex gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  hasServerToken
                    ? 'Optional override (using server GITHUB_TOKEN)'
                    : 'Paste ghp_... or github_pat_... (memory-only)'
                }
                value={oneTimeToken}
                onChange={(e) => onChangeToken(e.target.value)}
                className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              {oneTimeToken && (
                <button
                  type="button"
                  onClick={() => onChangeToken('')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 text-xs text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md hover:text-red-300 transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer min-h-[32px]">
                <input
                  type="checkbox"
                  checked={autoClearToken}
                  onChange={(e) => onToggleAutoClear(e.target.checked)}
                  className="w-4 h-4 accent-sky-400"
                />
                <span>Auto-clear token after click</span>
              </label>
              <span className="text-slate-400 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Never saved on phone
              </span>
            </div>
          </div>

          {/* Step 2: Dynamic Repo Picker or Create Repo */}
          <div className="pt-4 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-100">2. Choose or Create Repo</h2>
                {githubUserLogin && (
                  <p className="text-[11px] text-slate-400 font-mono truncate">
                    Signed in as <span className="text-sky-300">@{githubUserLogin}</span> · {userRepos.length} repos loaded
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLoadingRepos || !hasAnyAuth}
                  onClick={onLoadRepos}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-sky-300 bg-[#0B111B] border border-slate-800 rounded-md hover:border-sky-500/60 disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  <ListFilter className="w-3.5 h-3.5" />
                  {isLoadingRepos ? 'Loading...' : userRepos.length > 0 ? 'Refresh Repos' : 'Load Repos'}
                </button>

                <button
                  type="button"
                  disabled={!hasAnyAuth}
                  onClick={() => setShowCreateRepo((v) => !v)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-slate-200 bg-[#0B111B] border border-slate-800 rounded-md hover:border-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
                  New Repo
                </button>

                <button
                  type="button"
                  disabled={isVerifying || !hasValidRepo || !hasAnyAuth}
                  onClick={onVerifyRepo}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-slate-300 hover:text-sky-300 disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isVerifying ? 'animate-spin' : ''}`} />
                  Verify
                </button>
              </div>
            </div>

            {isLoadingRepos && userRepos.length === 0 && (
              <div className="flex items-center gap-2 text-xs text-sky-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Auto-loading your GitHub repositories...</span>
              </div>
            )}

            {userRepos.length > 0 && (
              <div className="space-y-2 text-xs">
                {userRepos.length > 6 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-3 pointer-events-none" />
                    <input
                      type="text"
                      value={repoSearch}
                      onChange={(e) => setRepoSearch(e.target.value)}
                      placeholder={`Filter ${userRepos.length} repositories...`}
                      className="w-full min-h-[38px] bg-[#0B111B] border border-slate-800 rounded-md pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                )}

                <label className="block space-y-1">
                  <span className="text-slate-400">
                    Pick from your GitHub repositories ({filteredRepos.length} shown)
                  </span>
                  <select
                    value={repoOwner && repoName ? `${repoOwner}/${repoName}` : ''}
                    onChange={(e) => {
                      const selected = userRepos.find((r) => r.fullName === e.target.value);
                      if (selected) {
                        onUpdateRepo({
                          owner: selected.owner,
                          repo: selected.name,
                          branch: selected.defaultBranch,
                        });
                      }
                    }}
                    className="w-full min-h-[44px] bg-[#0B111B] border border-sky-500/40 rounded-md px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-sky-400"
                  >
                    <option value="">
                      Select a repository ({filteredRepos.length} available)...
                    </option>
                    {filteredRepos.map((r) => (
                      <option key={r.id} value={r.fullName}>
                        {r.fullName} ({r.defaultBranch}){r.isPrivate ? ' · Private' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {showCreateRepo && (
              <form
                onSubmit={handleCreateSubmit}
                className="pt-3 border-t border-slate-800/80 space-y-3 text-xs"
              >
                <div className="font-medium text-slate-200">Create New GitHub Repository</div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newRepoName}
                    onChange={(e) => setNewRepoName(e.target.value)}
                    placeholder="my-project"
                    className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={isCreatingRepo}
                    className="min-h-[44px] px-4 font-semibold text-sky-300 bg-sky-500/15 border border-sky-500/40 rounded-md hover:bg-sky-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {isCreatingRepo ? 'Creating...' : 'Create Repo'}
                  </button>
                </div>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newRepoPrivate}
                    onChange={(e) => setNewRepoPrivate(e.target.checked)}
                    className="w-4 h-4 accent-sky-400"
                  />
                  <span>Make repository Private</span>
                </label>
              </form>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="block text-slate-400">Owner (or owner/repo)</span>
                <input
                  type="text"
                  placeholder="username or owner/repo"
                  value={repoOwner}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.includes('/')) {
                      const [o, r] = val.split('/');
                      onUpdateRepo({ owner: o.trim(), repo: (r ?? '').trim() });
                    } else {
                      onUpdateRepo({ owner: val });
                    }
                  }}
                  className="w-full min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 py-2 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-slate-400">Repository Name</span>
                <input
                  type="text"
                  placeholder="my-repository"
                  value={repoName}
                  onChange={(e) => onUpdateRepo({ repo: e.target.value })}
                  className="w-full min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 py-2 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-slate-400">Branch</span>
                <div className="relative">
                  <GitBranch className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-3.5 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="main"
                    value={repoBranch}
                    onChange={(e) => onUpdateRepo({ branch: e.target.value })}
                    className="w-full min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md pl-8 pr-3 py-2 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </label>
            </div>

            {verifyResult && (
              <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {verifyResult.fullName}
                  </span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {verifyResult.workflowsCount}{' '}
                    {verifyResult.workflowsCount === 1 ? 'workflow' : 'workflows'} detected
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onGoToRepo}
                  className="text-sky-400 hover:text-sky-300 font-medium whitespace-nowrap"
                >
                  Open Repo Files →
                </button>
              </div>
            )}
          </div>

          {/* Step 3: Send & Run Workflow */}
          <div className="pt-4 border-t border-slate-800 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-200 font-semibold">3. Send &amp; Run Workflow</span>
              <span className="font-mono text-slate-400 tabular-nums">
                {droppedFiles.length} {droppedFiles.length === 1 ? 'file' : 'files'} ready
              </span>
            </div>

            {droppedFiles.length > 0 && (
              <input
                type="text"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="Commit message (e.g. Send updates from GitPilot)"
                className="w-full min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            )}

            {/* Pre-Workflow Error Warning (Warn + 1-Tap Apply Fix, Still Allow Send) */}
            {droppedFiles.length > 0 && (hasStagedErrors || undoableFixCount > 0) && (
              <div
                className={`p-3 rounded-md border text-xs space-y-2.5 ${
                  hasStagedErrors
                    ? 'bg-amber-500/10 border-amber-500/35'
                    : 'bg-emerald-500/10 border-emerald-500/30'
                }`}
              >
                <div className="flex items-start gap-2">
                  {hasStagedErrors ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div
                      className={`font-semibold ${
                        hasStagedErrors ? 'text-amber-200' : 'text-emerald-200'
                      }`}
                    >
                      {hasStagedErrors
                        ? `${stagedCheckSummary.totalErrors} ${stagedCheckSummary.totalErrors === 1 ? 'error' : 'errors'} found in your build files`
                        : 'Suggested fixes applied — ready to send to workflow'}
                    </div>
                    {hasStagedErrors && (
                      <p className="text-amber-200/85 leading-relaxed">
                        Files:{' '}
                        <span className="font-mono">
                          {stagedCheckSummary.filesWithErrors.map((f) => f.repoPath).join(', ')}
                        </span>
                        . Apply a 1-tap fix now or still send to your workflow below.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-6">
                  {hasStagedErrors && hasFixableFiles && (
                    <button
                      type="button"
                      onClick={onApplyAllAiFixes}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-950 bg-emerald-400 rounded-md hover:bg-emerald-300 transition-colors whitespace-nowrap"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      Apply Suggested Fix
                      {stagedCheckSummary.fixableFiles.length > 1
                        ? ` (${stagedCheckSummary.fixableFiles.length})`
                        : ''}
                    </button>
                  )}

                  {hasStagedErrors && !hasFixableFiles && (
                    <button
                      type="button"
                      disabled={isBatchScanning}
                      onClick={onScanAllFiles}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-sky-300 bg-sky-500/15 border border-sky-500/40 rounded-md hover:bg-sky-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      {isBatchScanning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      {isBatchScanning && batchScanProgress
                        ? `Scanning ${batchScanProgress.done}/${batchScanProgress.total}...`
                        : 'Scan & Suggest Fix'}
                    </button>
                  )}

                  {undoableFixCount > 0 && (
                    <button
                      type="button"
                      onClick={onUndoAllFixes}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-amber-300 bg-[#0B111B] border border-slate-700 rounded-md hover:border-amber-400/60 transition-colors whitespace-nowrap"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Undo Fix
                    </button>
                  )}
                </div>

                {batchScanError && (
                  <p className="text-red-300 pl-6">{batchScanError}</p>
                )}
              </div>
            )}

            {/* Compact inline workflow selector */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
              {workflows.length > 0 ? (
                <>
                  <select
                    aria-label="Select GitHub Actions workflow"
                    value={activeWorkflowId}
                    onChange={(e) => onSelectWorkflowId(e.target.value)}
                    className="flex-1 min-h-[42px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                  >
                    {workflows.map((wf) => (
                      <option key={wf.id} value={String(wf.id)}>
                        {wf.name} ({wf.fileName})
                      </option>
                    ))}
                  </select>

                  {droppedFiles.length > 0 && (
                    <label className="flex items-center gap-2 text-slate-300 cursor-pointer min-h-[36px] shrink-0">
                      <input
                        type="checkbox"
                        checked={triggerOnPush}
                        onChange={(e) => setTriggerOnPush(e.target.checked)}
                        className="w-4 h-4 accent-sky-400"
                      />
                      <span>Run after send</span>
                    </label>
                  )}
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full text-slate-400">
                  <span>
                    {hasValidRepo && hasAnyAuth
                      ? 'No workflows detected in .github/workflows/ yet.'
                      : 'Connect a repo to auto-detect GitHub Actions workflows.'}
                  </span>
                  {hasValidRepo && hasAnyAuth && (
                    <button
                      type="button"
                      disabled={isLoadingWorkflows}
                      onClick={onLoadWorkflows}
                      className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-medium whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingWorkflows ? 'animate-spin' : ''}`} />
                      Detect Workflows
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Action Bar (No Redundant Bottom Drop CTA!) */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {droppedFiles.length > 0 && (
                <button
                  type="button"
                  disabled={isDeploying || isDispatching}
                  onClick={() =>
                    onPushFiles(
                      commitMessage,
                      triggerOnPush && Boolean(activeWorkflowId),
                      activeWorkflowId || undefined
                    )
                  }
                  className="min-h-[48px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <Rocket className="w-4 h-4" />
                  {isDeploying
                    ? 'Sending Files...'
                    : hasStagedErrors
                    ? `Send Anyway (${droppedFiles.length})`
                    : triggerOnPush && activeWorkflowFile
                    ? `Send & Run ${activeWorkflowFile}`
                    : `Send ${droppedFiles.length} ${droppedFiles.length === 1 ? 'File' : 'Files'}`}
                </button>
              )}

              <button
                type="button"
                disabled={isDeploying || isDispatching || !activeWorkflowId}
                onClick={() => onDispatchWorkflow(activeWorkflowId)}
                className={
                  droppedFiles.length === 0
                    ? 'min-h-[48px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-40 transition-colors whitespace-nowrap'
                    : 'min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-100 bg-[#0B111B] border border-slate-700 rounded-md hover:border-sky-500/60 disabled:opacity-40 transition-colors whitespace-nowrap'
                }
              >
                <Play className={`w-3.5 h-3.5 ${droppedFiles.length === 0 ? 'text-slate-950' : 'text-amber-400'}`} />
                {isDispatching
                  ? 'Triggering...'
                  : activeWorkflowFile
                  ? `Run ${activeWorkflowFile}`
                  : 'Run Workflow'}
              </button>

              {actionsUrl && (
                <a
                  href={actionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 sm:ml-auto whitespace-nowrap"
                >
                  Open GitHub Actions
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            {statusMessage && (
              <div className="p-3 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusMessage}</span>
              </div>
            )}

            {errorMessage && (
              <div className="p-3 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {deploySteps.length > 0 && (
              <div className="pt-1 space-y-2 text-xs">
                {deploySteps.map((step) => (
                  <div key={step.id} className="flex items-start gap-2.5">
                    {step.status === 'done' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    {step.status === 'warning' && (
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    {step.status === 'error' && (
                      <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-200">{step.label}</div>
                      <div className="text-slate-400 break-words">{step.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right 5 columns: Live Runs + Staged Build Files (only shown when files exist) */}
        <aside className="xl:col-span-5 space-y-4 sm:space-y-5">
          <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Live Workflow Runs &amp; Artifacts
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {isPolling
                    ? 'Auto-refreshing every 5s while building'
                    : 'Recent workflow runs & artifact .zips'}
                </p>
              </div>
              <button
                type="button"
                disabled={isLoadingRuns || !hasValidRepo || !hasAnyAuth}
                onClick={onRefreshRuns}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 text-xs text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md hover:border-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRuns ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {runs.length === 0 ? (
              <div className="py-4 text-xs text-slate-400 border-t border-slate-800 leading-relaxed">
                No workflow runs loaded yet. Pick a repository or tap{' '}
                <span className="text-slate-200 font-medium">Run Workflow</span> to launch a build.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 border-t border-slate-800 text-xs">
                {runs.map((run) => {
                  const statusColor =
                    run.conclusion === 'success'
                      ? 'text-emerald-400'
                      : run.conclusion === 'failure' || run.conclusion === 'cancelled'
                      ? 'text-red-400'
                      : 'text-amber-400';
                  const runFailed =
                    run.status === 'completed' &&
                    run.conclusion !== null &&
                    run.conclusion !== 'success';

                  return (
                    <div key={run.id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                            <span className="text-slate-100 font-semibold">#{run.runNumber}</span>
                            <span className="text-slate-600">·</span>
                            <span className={`font-semibold ${statusColor}`}>
                              {run.conclusion
                                ? run.conclusion.toUpperCase()
                                : run.status.replace('_', ' ').toUpperCase()}
                            </span>
                            <span className="text-slate-600">·</span>
                            <span className="text-slate-400">{run.sha}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 font-mono truncate">
                            {run.workflowName} · {run.branch} ·{' '}
                            {new Date(run.createdAt).toLocaleString()}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {runFailed && (
                            <button
                              type="button"
                              disabled={isRerunning || !hasAnyAuth}
                              onClick={() => onRerunRun(run.id)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2 text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded hover:bg-amber-500/20 disabled:opacity-40 whitespace-nowrap"
                            >
                              <RotateCw className={`w-3 h-3 ${isRerunning ? 'animate-spin' : ''}`} />
                              Re-run
                            </button>
                          )}

                          <a
                            href={run.htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] inline-flex items-center gap-1 px-2 text-sky-400 hover:text-sky-300 whitespace-nowrap"
                          >
                            Logs
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>

                      {run.artifacts.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {run.artifacts.map((art) => (
                            <button
                              key={art.id}
                              type="button"
                              disabled={art.expired || downloadingArtifactId === art.id || !hasAnyAuth}
                              onClick={() => handleArtifactClick(art)}
                              className="min-h-[42px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md hover:bg-emerald-500/20 disabled:opacity-40 transition-colors whitespace-nowrap"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {downloadingArtifactId === art.id
                                ? 'Downloading...'
                                : `${art.name}.zip (${formatBytes(art.sizeInBytes)})`}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {droppedFiles.length > 0 && (
            <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-100">Ready to Send</h2>
                <span className="text-xs font-mono text-slate-400 tabular-nums">
                  {droppedFiles.length} {droppedFiles.length === 1 ? 'file' : 'files'}
                </span>
              </div>

              <div className="divide-y divide-slate-800/80 border-t border-slate-800 text-xs">
                {droppedFiles.map((file) => {
                  const status = stagedCheckSummary.byFileId[file.id];
                  return (
                    <div
                      key={file.id}
                      className="py-2 first:pt-2.5 last:pb-0 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono truncate text-sky-300">{file.repoPath}</span>
                        {status && status.errorCount > 0 && (
                          <span className="font-mono text-[11px] text-red-400 tabular-nums shrink-0">
                            ({status.errorCount} {status.errorCount === 1 ? 'err' : 'errs'})
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-slate-500 font-mono tabular-nums whitespace-nowrap mr-1">
                          {formatBytes(file.sizeBytes)}
                        </span>

                        {file.encoding === 'utf8' && (
                          <button
                            type="button"
                            onClick={() => {
                              setInspectFile(file);
                              setCopiedInspect(false);
                            }}
                            aria-label={`Inspect ${file.repoPath}`}
                            title={`Inspect ${file.repoPath}`}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded text-slate-400 hover:text-sky-300 hover:bg-slate-800/70 transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onDeleteDroppedFile(file.id)}
                          aria-label={`Delete ${file.repoPath}`}
                          title={`Delete ${file.repoPath}`}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </aside>
      </div>

      {/* Inline File Preview Modal */}
      {inspectFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${inspectFile.repoPath}`}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setInspectFile(null)}
        >
          <div
            className="w-full sm:max-w-3xl max-h-[85vh] bg-[#111827] border border-slate-800 rounded-t-2xl sm:rounded-lg flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-sky-300 truncate">
                  {inspectFile.repoPath}
                </div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {formatBytes(inspectFile.sizeBytes)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(inspectFile.content);
                      setCopiedInspect(true);
                      setTimeout(() => setCopiedInspect(false), 1600);
                    } catch {
                      // ignore clipboard block
                    }
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-slate-200 bg-[#0B111B] border border-slate-800 rounded-md hover:border-slate-700 transition-colors whitespace-nowrap"
                >
                  {copiedInspect ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setInspectFile(null)}
                  aria-label="Close file preview"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-[#090E17] p-4 font-mono text-xs leading-relaxed">
              <pre className="text-slate-200 whitespace-pre">{inspectFile.content}</pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
