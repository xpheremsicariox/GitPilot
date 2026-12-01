import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Download,
  RotateCw,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Clock,
  Tag,
  Package,
  X,
  ArrowRight,
} from 'lucide-react';
import type {
  GitHubArtifact,
  GitHubReleaseAsset,
  GitHubReleaseSummary,
  GitHubWorkflowJob,
  GitHubWorkflowRun,
} from '../types/builder';

export type UnifiedDownloadItem =
  | {
      kind: 'artifact';
      key: string;
      label: string;
      sizeInBytes: number;
      expired: boolean;
      artifact: GitHubArtifact;
    }
  | {
      kind: 'release';
      key: string;
      label: string;
      sizeInBytes: number;
      tagName: string;
      asset: GitHubReleaseAsset;
    };

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(startedAt: string | null, completedAt: string | null, nowMs: number): string {
  if (!startedAt) return '';
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return '';
  const end = completedAt ? Date.parse(completedAt) : nowMs;
  const totalSec = Math.max(0, Math.floor((end - start) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export function buildUnifiedDownloads(
  run: GitHubWorkflowRun | null,
  latestRelease: GitHubReleaseSummary | null
): UnifiedDownloadItem[] {
  const items: UnifiedDownloadItem[] = [];

  if (run && run.artifacts.length > 0) {
    for (const art of run.artifacts) {
      items.push({
        kind: 'artifact',
        key: `art-${art.id}`,
        label: art.name.toLowerCase().endsWith('.zip') ? art.name : `${art.name}.zip`,
        sizeInBytes: art.sizeInBytes,
        expired: art.expired,
        artifact: art,
      });
    }
  }

  if (latestRelease && latestRelease.assets.length > 0) {
    // Prefer .zip release assets first
    const sortedAssets = [...latestRelease.assets].sort((a, b) => {
      const aZip = a.name.toLowerCase().endsWith('.zip') ? 0 : 1;
      const bZip = b.name.toLowerCase().endsWith('.zip') ? 0 : 1;
      return aZip - bZip;
    });

    for (const asset of sortedAssets) {
      items.push({
        kind: 'release',
        key: `rel-${asset.id}`,
        label: asset.name,
        sizeInBytes: asset.sizeInBytes,
        tagName: latestRelease.tagName,
        asset,
      });
    }
  }

  return items;
}

interface LiveActionsCardProps {
  trackedRun: GitHubWorkflowRun | null;
  latestRelease: GitHubReleaseSummary | null;
  jobs: GitHubWorkflowJob[];
  isWatchingForRun: boolean;
  isPolling: boolean;
  isLoadingJobs: boolean;
  isRerunning: boolean;
  downloadingKey: string | null;
  trackedCommitSha: string | null;
  hasAnyAuth: boolean;
  onDownloadItem: (item: UnifiedDownloadItem) => Promise<void>;
  onRerunRun: (runId: number) => Promise<void>;
  onRefresh: () => void;
}

export function LiveActionsCard({
  trackedRun,
  latestRelease,
  jobs,
  isWatchingForRun,
  isPolling,
  isLoadingJobs,
  isRerunning,
  downloadingKey,
  trackedCommitSha,
  hasAnyAuth,
  onDownloadItem,
  onRerunRun,
  onRefresh,
}: LiveActionsCardProps) {
  const [stepsExpanded, setStepsExpanded] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isRunning = Boolean(
    isWatchingForRun ||
      (trackedRun && (trackedRun.status === 'queued' || trackedRun.status === 'in_progress'))
  );
  const isSuccess = trackedRun?.status === 'completed' && trackedRun.conclusion === 'success';
  const isFailure =
    trackedRun?.status === 'completed' &&
    trackedRun.conclusion !== null &&
    trackedRun.conclusion !== 'success';

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const downloads = useMemo(
    () => buildUnifiedDownloads(trackedRun, latestRelease),
    [trackedRun, latestRelease]
  );

  const primaryDownload = downloads.find((d) => d.kind === 'release' || !d.expired) ?? null;
  const secondaryDownloads = primaryDownload
    ? downloads.filter((d) => d.key !== primaryDownload.key)
    : [];

  const failedStepSummary = useMemo(() => {
    for (const job of jobs) {
      const failedStep = job.steps.find(
        (s) => s.conclusion === 'failure' || s.conclusion === 'timed_out'
      );
      if (failedStep) {
        return { jobName: job.name, stepName: failedStep.name };
      }
      if (job.conclusion === 'failure') {
        return { jobName: job.name, stepName: null };
      }
    }
    return null;
  }, [jobs]);

  const activeStepSummary = useMemo(() => {
    for (const job of jobs) {
      const runningStep = job.steps.find((s) => s.status === 'in_progress');
      if (runningStep) {
        return `${job.name}: ${runningStep.name}`;
      }
    }
    return null;
  }, [jobs]);

  // Only render when there is an active push watch, a loaded run, or a latest release
  if (!isWatchingForRun && !trackedRun && !latestRelease) {
    return null;
  }

  const cardTone = isSuccess
    ? 'border-emerald-500/45 bg-emerald-500/[0.06]'
    : isFailure
    ? 'border-red-500/45 bg-red-500/[0.06]'
    : isRunning
    ? 'border-sky-500/45 bg-sky-500/[0.06]'
    : 'border-slate-800 bg-[#111827]';

  const elapsed = trackedRun
    ? formatDuration(
        trackedRun.createdAt,
        trackedRun.status === 'completed' ? trackedRun.updatedAt : null,
        nowMs
      )
    : '';

  return (
    <section className={`rounded-lg border p-3.5 sm:p-4 space-y-3 ${cardTone}`}>
      {/* Header Row: Status Badge + Metadata + Quick Refresh / Logs */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {isSuccess && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/45 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                Build Passed
              </span>
            )}
            {isFailure && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-red-500/20 border border-red-500/45 text-xs font-semibold text-red-300">
                <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                Build {trackedRun?.conclusion === 'cancelled' ? 'Cancelled' : 'Failed'}
              </span>
            )}
            {isRunning && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-xs font-semibold text-amber-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                {isWatchingForRun && !trackedRun
                  ? 'Waiting for GitHub Actions...'
                  : trackedRun?.status === 'queued'
                  ? 'Queued on GitHub'
                  : 'Building Live'}
              </span>
            )}

            {trackedRun && (
              <span className="text-xs font-mono text-slate-200 font-semibold tabular-nums">
                #{trackedRun.runNumber} · {trackedRun.workflowName}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-400 tabular-nums">
            {trackedRun ? (
              <>
                <span>{trackedRun.branch}</span>
                <span aria-hidden="true">·</span>
                <span>{trackedRun.sha}</span>
                {elapsed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {elapsed}
                    </span>
                  </>
                )}
              </>
            ) : trackedCommitSha ? (
              <span>Tracking commit {trackedCommitSha.slice(0, 7)} · Polling every 5s</span>
            ) : (
              latestRelease && (
                <span>Latest Release {latestRelease.tagName}</span>
              )
            )}
            {isPolling && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-sky-300">Live polling</span>
              </>
            )}
          </div>

          {isRunning && activeStepSummary && (
            <div className="text-xs text-sky-200 truncate">
              Running: <span className="font-mono">{activeStepSummary}</span>
            </div>
          )}

          {isFailure && failedStepSummary && (
            <div className="text-xs text-red-200">
              Failed in <span className="font-mono font-semibold">{failedStepSummary.jobName}</span>
              {failedStepSummary.stepName ? (
                <>
                  {' '}→ <span className="font-mono text-red-300">{failedStepSummary.stepName}</span>
                </>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 text-xs text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md hover:border-slate-700 whitespace-nowrap"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isLoadingJobs ? 'animate-spin' : ''}`} />
            Check
          </button>

          {trackedRun && (
            <a
              href={trackedRun.htmlUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 text-xs text-sky-300 bg-[#0B111B] border border-slate-800 rounded-md hover:border-sky-500/60 whitespace-nowrap"
            >
              Logs
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Primary Action Row: 1-Tap Download Release Zip (on Pass/Release) or Re-run Failed Build */}
      <div className="flex flex-wrap items-center gap-2">
        {primaryDownload && (isSuccess || (!isRunning && !isFailure)) && (
          <button
            type="button"
            disabled={
              !hasAnyAuth ||
              downloadingKey === primaryDownload.key ||
              (primaryDownload.kind === 'artifact' && primaryDownload.expired)
            }
            onClick={() => onDownloadItem(primaryDownload)}
            className="min-h-[46px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-950 bg-emerald-400 rounded-md hover:bg-emerald-300 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            {downloadingKey === primaryDownload.key ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>
              {downloadingKey === primaryDownload.key
                ? 'Downloading...'
                : `Download Release Zip (${formatBytes(primaryDownload.sizeInBytes)})`}
            </span>
          </button>
        )}

        {isSuccess && !primaryDownload && (
          <div className="text-xs text-emerald-200/85">
            Build passed — no Actions artifact or GitHub Release zip attached to this run.
          </div>
        )}

        {isFailure && trackedRun && (
          <button
            type="button"
            disabled={!hasAnyAuth || isRerunning}
            onClick={() => onRerunRun(trackedRun.id)}
            className="min-h-[46px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-950 bg-amber-400 rounded-md hover:bg-amber-300 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <RotateCw className={`w-4 h-4 ${isRerunning ? 'animate-spin' : ''}`} />
            {isRerunning ? 'Restarting Build...' : 'Re-run Failed Build'}
          </button>
        )}

        {primaryDownload && (
          <span className="text-[11px] font-mono text-slate-400 truncate max-w-full">
            {primaryDownload.kind === 'release' ? (
              <span className="inline-flex items-center gap-1 text-emerald-300/90">
                <Tag className="w-3 h-3 shrink-0" />
                Release {primaryDownload.tagName} · {primaryDownload.label}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-300/90">
                <Package className="w-3 h-3 shrink-0" />
                Artifact · {primaryDownload.label}
              </span>
            )}
          </span>
        )}
      </div>

      {/* Additional Artifacts & Release Assets */}
      {secondaryDownloads.length > 0 && (isSuccess || (!isRunning && !isFailure)) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {secondaryDownloads.map((item) => (
            <button
              key={item.key}
              type="button"
              disabled={
                !hasAnyAuth ||
                downloadingKey === item.key ||
                (item.kind === 'artifact' && item.expired)
              }
              onClick={() => onDownloadItem(item)}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 text-[11px] font-mono text-emerald-200 bg-[#0B111B] border border-emerald-500/30 rounded-md hover:border-emerald-400 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3 text-emerald-400 shrink-0" />
              <span>
                {downloadingKey === item.key
                  ? 'Downloading...'
                  : `${item.label} (${formatBytes(item.sizeInBytes)})`}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Live Job Steps Accordion */}
      {jobs.length > 0 && (
        <div className="pt-2 border-t border-slate-800/80 space-y-2">
          <button
            type="button"
            onClick={() => setStepsExpanded((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-xs text-slate-300 hover:text-slate-100"
          >
            <span className="font-medium">
              Live Job Steps ({jobs.length} {jobs.length === 1 ? 'job' : 'jobs'})
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              {stepsExpanded ? 'Hide' : 'Show'}
              {stepsExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>
          </button>

          {stepsExpanded && (
            <div className="space-y-2.5">
              {jobs.map((job) => (
                <div key={job.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-300">
                    <span className="font-semibold truncate">{job.name}</span>
                    <span className="text-slate-400 shrink-0 tabular-nums">
                      {formatDuration(job.startedAt, job.completedAt, nowMs)}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-800/60 bg-[#0B111B]/80 border border-slate-800/80 rounded-md px-2.5">
                    {job.steps.map((step) => {
                      const stepPassed = step.conclusion === 'success';
                      const stepFailed =
                        step.conclusion === 'failure' || step.conclusion === 'timed_out';
                      const stepActive = step.status === 'in_progress';
                      const stepDur = formatDuration(step.startedAt, step.completedAt, nowMs);

                      return (
                        <div
                          key={step.number}
                          className={`py-1.5 flex items-center justify-between gap-2 text-[11px] ${
                            stepFailed ? 'text-red-300 font-medium' : 'text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {stepPassed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : stepFailed ? (
                              <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            ) : stepActive ? (
                              <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <span className="truncate">{step.name}</span>
                          </div>
                          {stepDur && (
                            <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                              {stepDur}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

interface LiveBuildAlertBannerProps {
  trackedRun: GitHubWorkflowRun | null;
  latestRelease: GitHubReleaseSummary | null;
  isWatchingForRun: boolean;
  isRerunning: boolean;
  downloadingKey: string | null;
  hasAnyAuth: boolean;
  onDownloadItem: (item: UnifiedDownloadItem) => Promise<void>;
  onRerunRun: (runId: number) => Promise<void>;
  onOpenWorkflow: () => void;
  onDismiss: () => void;
}

export function LiveBuildAlertBanner({
  trackedRun,
  latestRelease,
  isWatchingForRun,
  isRerunning,
  downloadingKey,
  hasAnyAuth,
  onDownloadItem,
  onRerunRun,
  onOpenWorkflow,
  onDismiss,
}: LiveBuildAlertBannerProps) {
  const isRunning = Boolean(
    isWatchingForRun ||
      (trackedRun && (trackedRun.status === 'queued' || trackedRun.status === 'in_progress'))
  );
  const isSuccess = trackedRun?.status === 'completed' && trackedRun.conclusion === 'success';
  const isFailure =
    trackedRun?.status === 'completed' &&
    trackedRun.conclusion !== null &&
    trackedRun.conclusion !== 'success';

  const downloads = useMemo(
    () => buildUnifiedDownloads(trackedRun, latestRelease),
    [trackedRun, latestRelease]
  );
  const primaryDownload = downloads.find((d) => d.kind === 'release' || !d.expired) ?? null;

  if (!isRunning && !isSuccess && !isFailure) {
    return null;
  }

  const barTone = isSuccess
    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
    : isFailure
    ? 'bg-red-500/15 border-red-500/40 text-red-200'
    : 'bg-sky-500/15 border-sky-500/40 text-sky-200';

  return (
    <div className={`border-b ${barTone}`}>
      <div className="max-w-5xl mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {isSuccess ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : isFailure ? (
            <XCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : (
            <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
          )}
          <span className="font-semibold truncate">
            {isSuccess
              ? `Build #${trackedRun?.runNumber} Passed`
              : isFailure
              ? `Build #${trackedRun?.runNumber} Failed`
              : trackedRun
              ? `Building #${trackedRun.runNumber} (${trackedRun.workflowName})...`
              : 'Waiting for GitHub Actions build...'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isSuccess && primaryDownload && (
            <button
              type="button"
              disabled={!hasAnyAuth || downloadingKey === primaryDownload.key}
              onClick={() => onDownloadItem(primaryDownload)}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 rounded-md bg-emerald-400 text-slate-950 font-semibold hover:bg-emerald-300 disabled:opacity-45 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingKey === primaryDownload.key ? 'Downloading...' : 'Download Release Zip'}
            </button>
          )}

          {isFailure && trackedRun && (
            <button
              type="button"
              disabled={!hasAnyAuth || isRerunning}
              onClick={() => onRerunRun(trackedRun.id)}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 rounded-md bg-amber-400 text-slate-950 font-semibold hover:bg-amber-300 disabled:opacity-45 whitespace-nowrap"
            >
              <RotateCw className={`w-3.5 h-3.5 ${isRerunning ? 'animate-spin' : ''}`} />
              {isRerunning ? 'Restarting...' : 'Re-run'}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenWorkflow}
            className="min-h-[34px] inline-flex items-center gap-1 px-2 rounded-md bg-[#0B111B]/80 border border-slate-700/80 text-slate-200 hover:text-sky-300 whitespace-nowrap"
          >
            View
            <ArrowRight className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss build alert"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
