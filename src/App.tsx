import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Rocket,
  FolderGit2,
  UploadCloud,
  HelpCircle,
  ChevronDown,
} from 'lucide-react';
import type {
  CachedCodeCheckEntry,
  CodeCheckReport,
  DroppedProjectFile,
  GitHubArtifact,
  GitHubDeployStep,
  GitHubReleaseAsset,
  GitHubReleaseSummary,
  GitHubRepoSummary,
  GitHubWorkflowInfo,
  GitHubWorkflowJob,
  GitHubWorkflowRun,
  RepoVerifyResult,
  SavedWorkspace,
  StagedCodeCheckSummary,
  StagedFileCheckStatus,
} from './types/builder';
import { getCodeContentSignature, runLocalCodeCheck } from './lib/codeChecker';
import { sanitizeDroppedRepoPath } from './lib/zipTools';
import { loadCustomFolderPresets, saveCustomFolderPresets } from './lib/folderPresets';
import {
  aiCodeCheckRequest,
  ghCreateRepo,
  ghDeployAndBuild,
  ghDispatchWorkflow,
  ghDownloadArtifact,
  ghDownloadReleaseAsset,
  ghListRepos,
  ghListRunJobs,
  ghListRunsAndRelease,
  ghListWorkflows,
  ghRerunWorkflow,
  ghVerifyRepo,
  probeBackendConfig,
} from './lib/githubApi';
import { LaunchpadView } from './components/LaunchpadView';
import { DropZoneView } from './components/DropZoneView';
import { RepoBrowserView } from './components/RepoBrowserView';
import { HelpView } from './components/HelpView';
import { WorkspacesModal } from './components/BuildsLibraryView';
import { OfflineIndicator, ShareAppButton } from './components/PWAInstallButton';
import { LiveBuildAlertBanner, type UnifiedDownloadItem } from './components/LiveActionsTracker';

type WorkspaceTab = 'workflow' | 'repo' | 'build' | 'help';

const WORKSPACES_STORAGE_KEY = 'gitpilot_workspaces_v1';
const ACTIVE_WORKSPACE_KEY = 'gitpilot_active_workspace_v1';

function createDefaultWorkspace(): SavedWorkspace {
  return {
    id: 'ws-default',
    label: 'My Workspace',
    updatedAt: new Date().toISOString(),
    repoOwner: '',
    repoName: '',
    repoBranch: 'main',
  };
}

function loadSavedWorkspaces(): SavedWorkspace[] {
  try {
    const raw = localStorage.getItem(WORKSPACES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as SavedWorkspace[];
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return [createDefaultWorkspace()];
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'workflow', label: 'Workflow', icon: Rocket },
  { id: 'repo', label: 'Repo', icon: FolderGit2 },
  { id: 'build', label: 'Build', icon: UploadCloud },
  { id: 'help', label: 'Help', icon: HelpCircle },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('workflow');
  const [showWorkspacesModal, setShowWorkspacesModal] = useState(false);

  const [workspaces, setWorkspaces] = useState<SavedWorkspace[]>(loadSavedWorkspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => {
    try {
      const savedId = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
      if (savedId) return savedId;
    } catch {
      // ignore
    }
    return 'ws-default';
  });

  // Session-only memory state (token, build files, and AI scan cache are NEVER written to localStorage)
  const [oneTimeToken, setOneTimeToken] = useState('');
  const [autoClearToken, setAutoClearToken] = useState(false);
  const [hasServerToken, setHasServerToken] = useState(false);
  const [droppedFilesByWorkspace, setDroppedFilesByWorkspace] = useState<
    Record<string, DroppedProjectFile[]>
  >({});
  const [foldersByWorkspace, setFoldersByWorkspace] = useState<Record<string, string[]>>({});

  // Shared Code Checker cache & undo snapshots across Build and Workflow tabs
  const [aiReportsByFileId, setAiReportsByFileId] = useState<Record<string, CachedCodeCheckEntry>>(
    {}
  );
  const [preFixByFileId, setPreFixByFileId] = useState<Record<string, string>>({});
  const [isBatchScanning, setIsBatchScanning] = useState(false);
  const [batchScanProgress, setBatchScanProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [batchScanError, setBatchScanError] = useState<string | null>(null);

  const [folderPresets, setFolderPresets] = useState<string[]>(loadCustomFolderPresets);

  const [githubUserLogin, setGithubUserLogin] = useState('');
  const [userRepos, setUserRepos] = useState<GitHubRepoSummary[]>([]);
  const [isLoadingRepos, setIsLoadingRepos] = useState(false);
  const [isCreatingRepo, setIsCreatingRepo] = useState(false);
  const lastAutoLoadedAuthRef = useRef<string>('');

  const [workflows, setWorkflows] = useState<GitHubWorkflowInfo[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState('');
  const [isLoadingWorkflows, setIsLoadingWorkflows] = useState(false);

  const [verifyResult, setVerifyResult] = useState<RepoVerifyResult | null>(null);
  const [deploySteps, setDeploySteps] = useState<GitHubDeployStep[]>([]);
  const [runs, setRuns] = useState<GitHubWorkflowRun[]>([]);
  const [latestRelease, setLatestRelease] = useState<GitHubReleaseSummary | null>(null);
  const [latestJobs, setLatestJobs] = useState<GitHubWorkflowJob[]>([]);
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);
  const [isRerunning, setIsRerunning] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const [trackedCommitSha, setTrackedCommitSha] = useState<string | null>(null);
  const [isWatchingForRun, setIsWatchingForRun] = useState(false);
  const watchTimerRef = useRef<number | null>(null);
  const [dismissedBannerRunId, setDismissedBannerRunId] = useState<number | null>(null);

  const [actionsUrl, setActionsUrl] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isVerifying, setIsVerifying] = useState(false);
  const [isDeploying, setIsDeploying] = useState(false);
  const [isDispatching, setIsDispatching] = useState(false);
  const [isLoadingRuns, setIsLoadingRuns] = useState(false);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const activeDroppedFiles = droppedFilesByWorkspace[activeWorkspace.id] ?? [];
  const activeFolders = foldersByWorkspace[activeWorkspace.id] ?? [];

  const handleChangeFolderPresets = useCallback((next: string[]) => {
    const saved = saveCustomFolderPresets(next);
    setFolderPresets(saved);
  }, []);

  // Live combined instant auto-scan + cached AI scan summary across all staged build files
  const stagedCheckSummary: StagedCodeCheckSummary = useMemo(() => {
    let textFileCount = 0;
    let aiScannedCount = 0;
    let totalErrors = 0;
    let totalWarnings = 0;
    let totalAlternatives = 0;
    const filesWithErrors: StagedFileCheckStatus[] = [];
    const fixableFiles: StagedFileCheckStatus[] = [];
    const byFileId: Record<string, StagedFileCheckStatus> = {};

    for (const file of activeDroppedFiles) {
      if (file.encoding !== 'utf8') continue;
      textFileCount += 1;

      const sig = getCodeContentSignature(file.repoPath, file.content);
      const cached = aiReportsByFileId[file.id];
      const aiReport = cached && cached.signature === sig ? cached.report : null;
      const report = aiReport ?? runLocalCodeCheck(file.repoPath, file.content);

      if (aiReport) aiScannedCount += 1;

      const errorCount = report.issues.filter((i) => i.severity === 'error').length;
      const warningCount = report.issues.filter((i) => i.severity === 'warning').length;
      const alternativeCount = report.alternatives.length;
      const hasAiFix = Boolean(aiReport?.fixedCode) && aiReport?.fixedCode !== file.content;

      const entry: StagedFileCheckStatus = {
        id: file.id,
        repoPath: file.repoPath,
        source: aiReport ? 'ai' : 'local',
        errorCount,
        warningCount,
        alternativeCount,
        hasAiFix,
        fixedCode: hasAiFix ? aiReport?.fixedCode : undefined,
      };

      byFileId[file.id] = entry;
      totalErrors += errorCount;
      totalWarnings += warningCount;
      totalAlternatives += alternativeCount;
      if (errorCount > 0) filesWithErrors.push(entry);
      if (hasAiFix) fixableFiles.push(entry);
    }

    return {
      textFileCount,
      aiScannedCount,
      totalErrors,
      totalWarnings,
      totalAlternatives,
      filesWithErrors,
      fixableFiles,
      byFileId,
    };
  }, [activeDroppedFiles, aiReportsByFileId]);

  const undoableFixCount = useMemo(
    () => activeDroppedFiles.filter((f) => preFixByFileId[f.id] !== undefined).length,
    [activeDroppedFiles, preFixByFileId]
  );

  useEffect(() => {
    try {
      localStorage.setItem(WORKSPACES_STORAGE_KEY, JSON.stringify(workspaces));
    } catch {
      // ignore quota errors
    }
  }, [workspaces]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_WORKSPACE_KEY, activeWorkspace.id);
    } catch {
      // ignore
    }
  }, [activeWorkspace.id]);

  useEffect(() => {
    probeBackendConfig()
      .then((cfg) => {
        setHasServerToken(cfg.hasServerToken);
      })
      .catch(() => {});
  }, []);

  const updateActiveWorkspace = useCallback(
    (updater: (prev: SavedWorkspace) => SavedWorkspace) => {
      setWorkspaces((list) =>
        list.map((w) =>
          w.id === activeWorkspace.id
            ? { ...updater(w), updatedAt: new Date().toISOString() }
            : w
        )
      );
    },
    [activeWorkspace.id]
  );

  const handleUpdateRepo = useCallback(
    (patch: { owner?: string; repo?: string; branch?: string }) => {
      updateActiveWorkspace((prev) => {
        const nextOwner = patch.owner !== undefined ? patch.owner : prev.repoOwner;
        const nextRepo = patch.repo !== undefined ? patch.repo : prev.repoName;
        const nextBranch = patch.branch !== undefined ? patch.branch : prev.repoBranch;
        const nextLabel =
          prev.label === 'My Workspace' && nextRepo.trim() ? nextRepo.trim() : prev.label;
        return {
          ...prev,
          label: nextLabel,
          repoOwner: nextOwner,
          repoName: nextRepo,
          repoBranch: nextBranch,
        };
      });
    },
    [updateActiveWorkspace]
  );

  const handleAddDroppedFiles = useCallback(
    (incoming: DroppedProjectFile[]) => {
      setBatchScanError(null);
      setDroppedFilesByWorkspace((prev) => {
        const current = prev[activeWorkspace.id] ?? [];
        const merged = [...current];
        for (const item of incoming) {
          const idx = merged.findIndex(
            (existing) => existing.repoPath.toLowerCase() === item.repoPath.toLowerCase()
          );
          if (idx >= 0) {
            merged[idx] = item;
          } else {
            merged.push(item);
          }
        }
        return { ...prev, [activeWorkspace.id]: merged };
      });
    },
    [activeWorkspace.id]
  );

  const handleUpdateDroppedFile = useCallback(
    (id: string, patch: { repoPath?: string; content?: string }) => {
      setDroppedFilesByWorkspace((prev) => ({
        ...prev,
        [activeWorkspace.id]: (prev[activeWorkspace.id] ?? []).map((item) => {
          if (item.id !== id) return item;
          const nextPath = patch.repoPath !== undefined ? patch.repoPath : item.repoPath;
          const nextContent = patch.content !== undefined ? patch.content : item.content;
          const nextSize =
            patch.content !== undefined && item.encoding === 'utf8'
              ? new TextEncoder().encode(nextContent).length
              : item.sizeBytes;
          return {
            ...item,
            repoPath: nextPath,
            fileName: nextPath.split('/').pop() || item.fileName,
            content: nextContent,
            sizeBytes: nextSize,
          };
        }),
      }));
    },
    [activeWorkspace.id]
  );

  const handleDeleteDroppedFile = useCallback(
    (id: string) => {
      setDroppedFilesByWorkspace((prev) => ({
        ...prev,
        [activeWorkspace.id]: (prev[activeWorkspace.id] ?? []).filter((f) => f.id !== id),
      }));
      setAiReportsByFileId((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setPreFixByFileId((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [activeWorkspace.id]
  );

  const handleClearDroppedFiles = useCallback(() => {
    const fileIds = new Set((droppedFilesByWorkspace[activeWorkspace.id] ?? []).map((f) => f.id));
    setDroppedFilesByWorkspace((prev) => ({ ...prev, [activeWorkspace.id]: [] }));
    setFoldersByWorkspace((prev) => ({ ...prev, [activeWorkspace.id]: [] }));
    setAiReportsByFileId((prev) => {
      const next = { ...prev };
      for (const id of fileIds) delete next[id];
      return next;
    });
    setPreFixByFileId((prev) => {
      const next = { ...prev };
      for (const id of fileIds) delete next[id];
      return next;
    });
    setBatchScanError(null);
  }, [activeWorkspace.id, droppedFilesByWorkspace]);

  const handleCreateFolder = useCallback(
    (rawFolderPath: string): string | null => {
      const clean = sanitizeDroppedRepoPath(rawFolderPath);
      if (!clean) return null;
      setFoldersByWorkspace((prev) => {
        const current = prev[activeWorkspace.id] ?? [];
        if (current.some((f) => f.toLowerCase() === clean.toLowerCase())) {
          return prev;
        }
        return { ...prev, [activeWorkspace.id]: [...current, clean] };
      });
      return clean;
    },
    [activeWorkspace.id]
  );

  const handleDeleteFolder = useCallback(
    (folderPath: string) => {
      const lower = folderPath.toLowerCase();
      setFoldersByWorkspace((prev) => ({
        ...prev,
        [activeWorkspace.id]: (prev[activeWorkspace.id] ?? []).filter(
          (f) => f.toLowerCase() !== lower && !f.toLowerCase().startsWith(`${lower}/`)
        ),
      }));
    },
    [activeWorkspace.id]
  );

  const handleStoreAiReport = useCallback(
    (fileId: string, signature: string, report: CodeCheckReport) => {
      setAiReportsByFileId((prev) => ({
        ...prev,
        [fileId]: { signature, report },
      }));
    },
    []
  );

  const handleApplyFixToFile = useCallback(
    (fileId: string, fixedCode: string) => {
      const target = activeDroppedFiles.find((f) => f.id === fileId);
      if (!target || target.encoding !== 'utf8') return;
      setPreFixByFileId((prev) => ({
        ...prev,
        [fileId]: prev[fileId] !== undefined ? prev[fileId] : target.content,
      }));
      handleUpdateDroppedFile(fileId, { content: fixedCode });
    },
    [activeDroppedFiles, handleUpdateDroppedFile]
  );

  const handleUndoFixOnFile = useCallback(
    (fileId: string) => {
      const original = preFixByFileId[fileId];
      if (original === undefined) return;
      handleUpdateDroppedFile(fileId, { content: original });
      setPreFixByFileId((prev) => {
        const next = { ...prev };
        delete next[fileId];
        return next;
      });
    },
    [handleUpdateDroppedFile, preFixByFileId]
  );

  const handleApplyAllAiFixes = useCallback(() => {
    if (stagedCheckSummary.fixableFiles.length === 0) return;
    const fixMap = new Map<string, string>();
    for (const item of stagedCheckSummary.fixableFiles) {
      if (item.fixedCode !== undefined) {
        fixMap.set(item.id, item.fixedCode);
      }
    }
    if (fixMap.size === 0) return;

    setPreFixByFileId((prev) => {
      const next = { ...prev };
      for (const file of activeDroppedFiles) {
        if (fixMap.has(file.id) && next[file.id] === undefined) {
          next[file.id] = file.content;
        }
      }
      return next;
    });

    setDroppedFilesByWorkspace((prev) => ({
      ...prev,
      [activeWorkspace.id]: (prev[activeWorkspace.id] ?? []).map((item) => {
        const fixed = fixMap.get(item.id);
        if (fixed === undefined) return item;
        return {
          ...item,
          content: fixed,
          sizeBytes: new TextEncoder().encode(fixed).length,
        };
      }),
    }));
  }, [activeDroppedFiles, activeWorkspace.id, stagedCheckSummary.fixableFiles]);

  const handleUndoAllFixes = useCallback(() => {
    const activeIds = new Set(activeDroppedFiles.map((f) => f.id));
    setDroppedFilesByWorkspace((prev) => ({
      ...prev,
      [activeWorkspace.id]: (prev[activeWorkspace.id] ?? []).map((item) => {
        const original = preFixByFileId[item.id];
        if (original === undefined) return item;
        return {
          ...item,
          content: original,
          sizeBytes: new TextEncoder().encode(original).length,
        };
      }),
    }));
    setPreFixByFileId((prev) => {
      const next = { ...prev };
      for (const id of activeIds) delete next[id];
      return next;
    });
  }, [activeDroppedFiles, activeWorkspace.id, preFixByFileId]);

  const handleScanAllStagedFiles = useCallback(async () => {
    const textFiles = activeDroppedFiles.filter((f) => f.encoding === 'utf8' && f.content.trim().length > 0);
    if (textFiles.length === 0) {
      setBatchScanError('Upload at least one non-empty text code file before running AI Scan.');
      return;
    }

    setBatchScanError(null);
    setIsBatchScanning(true);
    setBatchScanProgress({ done: 0, total: textFiles.length });

    let firstError: string | null = null;
    for (let i = 0; i < textFiles.length; i += 1) {
      const file = textFiles[i];
      setBatchScanProgress({ done: i + 1, total: textFiles.length });

      try {
        const result = await aiCodeCheckRequest(file.repoPath, file.content);
        if (!result.ok || !result.report) {
          if (!firstError) {
            firstError = result.error || `AI scan failed on ${file.repoPath}.`;
          }
          if (result.isStaticHost) {
            break;
          }
          continue;
        }
        const sig = getCodeContentSignature(file.repoPath, file.content);
        handleStoreAiReport(file.id, sig, result.report);
      } catch {
        if (!firstError) {
          firstError = 'Network error while contacting AI Code Checker.';
        }
        break;
      }
    }

    if (firstError) {
      setBatchScanError(firstError);
    }
    setIsBatchScanning(false);
    setBatchScanProgress(null);
  }, [activeDroppedFiles, handleStoreAiReport]);

  const hasValidRepo =
    activeWorkspace.repoOwner.trim().length > 0 && activeWorkspace.repoName.trim().length > 0;
  const hasAnyAuth = oneTimeToken.trim().length >= 10 || hasServerToken;

  const fetchWorkflows = useCallback(
    async (owner: string, repo: string, branch: string, tokenOverride?: string) => {
      if (!owner.trim() || !repo.trim()) return;
      const effectiveToken = (tokenOverride ?? oneTimeToken).trim();
      if (effectiveToken.length < 10 && !hasServerToken) return;

      setIsLoadingWorkflows(true);
      try {
        const result = await ghListWorkflows(effectiveToken, {
          owner: owner.trim(),
          repo: repo.trim(),
          branch: branch.trim() || 'main',
        });
        if (result.ok) {
          setWorkflows(result.workflows);
          setSelectedWorkflowId((prev) => {
            if (prev && result.workflows.some((w) => String(w.id) === prev)) return prev;
            return result.workflows[0] ? String(result.workflows[0].id) : '';
          });
        }
      } catch {
        // keep current workflow list
      } finally {
        setIsLoadingWorkflows(false);
      }
    },
    [hasServerToken, oneTimeToken]
  );

  const fetchRunJobs = useCallback(
    async (runId: number, tokenOverride?: string) => {
      if (!activeWorkspace.repoOwner.trim() || !activeWorkspace.repoName.trim()) return;
      const effectiveToken = (tokenOverride ?? oneTimeToken).trim();
      if (effectiveToken.length < 10 && !hasServerToken) return;

      setIsLoadingJobs(true);
      try {
        const result = await ghListRunJobs(
          effectiveToken,
          {
            owner: activeWorkspace.repoOwner.trim(),
            repo: activeWorkspace.repoName.trim(),
            branch: activeWorkspace.repoBranch.trim() || 'main',
          },
          runId
        );
        if (result.ok) {
          setLatestJobs(result.jobs);
        }
      } catch {
        // keep existing job steps on transient network glitch
      } finally {
        setIsLoadingJobs(false);
      }
    },
    [
      activeWorkspace.repoBranch,
      activeWorkspace.repoName,
      activeWorkspace.repoOwner,
      hasServerToken,
      oneTimeToken,
    ]
  );

  const fetchRuns = useCallback(
    async (tokenOverride?: string, workflowFilter?: string, shaHint?: string | null) => {
      if (!activeWorkspace.repoOwner.trim() || !activeWorkspace.repoName.trim()) return;
      const effectiveToken = (tokenOverride ?? oneTimeToken).trim();
      if (effectiveToken.length < 10 && !hasServerToken) return;

      setIsLoadingRuns(true);
      try {
        const result = await ghListRunsAndRelease(
          effectiveToken,
          {
            owner: activeWorkspace.repoOwner.trim(),
            repo: activeWorkspace.repoName.trim(),
            branch: activeWorkspace.repoBranch.trim() || 'main',
          },
          workflowFilter
        );
        if (result.ok) {
          const nextRuns = result.runs;
          setRuns(nextRuns);
          setLatestRelease(result.latestRelease);

          const targetSha = shaHint !== undefined ? shaHint : trackedCommitSha;
          const matched = targetSha
            ? nextRuns.find(
                (r) =>
                  r.fullSha === targetSha ||
                  r.sha.toLowerCase() === targetSha.slice(0, 7).toLowerCase()
              )
            : nextRuns[0];

          const targetRun = matched ?? nextRuns[0];
          if (targetRun) {
            if (matched && targetRun.status === 'completed') {
              setIsWatchingForRun(false);
              if (watchTimerRef.current) {
                window.clearTimeout(watchTimerRef.current);
                watchTimerRef.current = null;
              }
            }
            void fetchRunJobs(targetRun.id, tokenOverride);
          }
        }
      } catch {
        // keep current runs
      } finally {
        setIsLoadingRuns(false);
      }
    },
    [
      activeWorkspace.repoBranch,
      activeWorkspace.repoName,
      activeWorkspace.repoOwner,
      fetchRunJobs,
      hasServerToken,
      oneTimeToken,
      trackedCommitSha,
    ]
  );

  const startTrackingBuild = useCallback(
    (commitSha?: string | null, tokenOverride?: string) => {
      const normalizedSha = commitSha?.trim() || null;
      setTrackedCommitSha(normalizedSha);
      setDismissedBannerRunId(null);
      setIsWatchingForRun(true);

      if (watchTimerRef.current) {
        window.clearTimeout(watchTimerRef.current);
      }
      watchTimerRef.current = window.setTimeout(() => {
        setIsWatchingForRun(false);
        watchTimerRef.current = null;
      }, 45_000);

      window.setTimeout(() => {
        void fetchRuns(tokenOverride, undefined, normalizedSha);
      }, 1500);
    },
    [fetchRuns]
  );

  useEffect(() => {
    return () => {
      if (watchTimerRef.current) {
        window.clearTimeout(watchTimerRef.current);
      }
    };
  }, []);

  const trackedRun = useMemo(() => {
    if (trackedCommitSha) {
      const matched = runs.find(
        (r) =>
          r.fullSha === trackedCommitSha ||
          r.sha.toLowerCase() === trackedCommitSha.slice(0, 7).toLowerCase()
      );
      if (matched) return matched;
      if (isWatchingForRun) return null;
    }
    return runs[0] ?? null;
  }, [runs, trackedCommitSha, isWatchingForRun]);

  // Auto-detect workflows & latest runs/release when repo is linked and auth is ready
  useEffect(() => {
    if (hasValidRepo && hasAnyAuth) {
      fetchWorkflows(
        activeWorkspace.repoOwner,
        activeWorkspace.repoName,
        activeWorkspace.repoBranch
      );
      fetchRuns();
    } else {
      setWorkflows([]);
      setSelectedWorkflowId('');
      setRuns([]);
      setLatestRelease(null);
      setLatestJobs([]);
    }
  }, [
    activeWorkspace.repoOwner,
    activeWorkspace.repoName,
    activeWorkspace.repoBranch,
    hasValidRepo,
    hasAnyAuth,
    fetchWorkflows,
    fetchRuns,
  ]);

  const hasActiveRun = runs.some((r) => r.status === 'queued' || r.status === 'in_progress');
  const isPolling = (hasActiveRun || isWatchingForRun) && hasAnyAuth && hasValidRepo;

  useEffect(() => {
    if (!isPolling) return;
    const interval = window.setInterval(() => {
      void fetchRuns();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [isPolling, fetchRuns]);

  const handleLoadRepos = useCallback(
    async (silent = false) => {
      if (!silent) {
        setErrorMessage(null);
        setStatusMessage(null);
      }
      if (!hasAnyAuth) {
        if (!silent) {
          setErrorMessage('Paste your Classic GitHub token first to load your repositories.');
        }
        return;
      }

      setIsLoadingRepos(true);
      try {
        const result = await ghListRepos(oneTimeToken);
        if (!result.ok) {
          if (!silent) {
            setErrorMessage(result.error || 'Could not load repositories.');
          }
          return;
        }
        setUserRepos(result.repos);
        if (result.userLogin) {
          setGithubUserLogin(result.userLogin);
        }
        if (!silent) {
          setStatusMessage(
            `Loaded ${result.repos.length} GitHub repositories. Pick one from the dropdown below.`
          );
        }
      } catch {
        if (!silent) {
          setErrorMessage('Network error while loading your repositories.');
        }
      } finally {
        setIsLoadingRepos(false);
      }
    },
    [hasAnyAuth, oneTimeToken]
  );

  // Auto-fetch user's repositories as soon as a valid GitHub token is pasted (or server token exists)
  useEffect(() => {
    const trimmed = oneTimeToken.trim();
    const looksLikeToken =
      trimmed.startsWith('ghp_') ||
      trimmed.startsWith('github_pat_') ||
      trimmed.startsWith('gho_') ||
      trimmed.length >= 20;

    const authKey = looksLikeToken ? trimmed : hasServerToken ? '__server__' : '';
    if (!authKey) {
      if (!trimmed && !hasServerToken) {
        lastAutoLoadedAuthRef.current = '';
        setUserRepos([]);
        setGithubUserLogin('');
      }
      return;
    }

    if (lastAutoLoadedAuthRef.current === authKey) {
      return;
    }

    const timer = window.setTimeout(() => {
      lastAutoLoadedAuthRef.current = authKey;
      void handleLoadRepos(true);
    }, 450);

    return () => window.clearTimeout(timer);
  }, [oneTimeToken, hasServerToken, handleLoadRepos]);

  const handleCreateRepo = async (name: string, isPrivate: boolean) => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!hasAnyAuth) {
      setErrorMessage('Paste your Classic GitHub token first to create a repository.');
      return;
    }

    setIsCreatingRepo(true);
    try {
      const result = await ghCreateRepo(oneTimeToken, {
        name,
        isPrivate,
        description: 'Created with GitPilot',
      });
      if (!result.ok) {
        setErrorMessage(result.error || 'Could not create repository.');
        return;
      }

      handleUpdateRepo({
        owner: result.owner ?? '',
        repo: result.repo ?? name,
        branch: result.defaultBranch || 'main',
      });
      if (result.htmlUrl) {
        setActionsUrl(`${result.htmlUrl}/actions`);
      }
      setVerifyResult(null);
      setWorkflows([]);
      setRuns([]);
      setStatusMessage(`Created repository ${result.fullName}.`);
    } catch {
      setErrorMessage('Network error while creating repository.');
    } finally {
      setIsCreatingRepo(false);
    }
  };

  const handleVerifyRepo = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!hasValidRepo) {
      setErrorMessage('Enter or pick a GitHub repository first.');
      return;
    }
    if (!hasAnyAuth) {
      setErrorMessage('Paste your Classic GitHub token first.');
      return;
    }

    setIsVerifying(true);
    try {
      const response = await ghVerifyRepo(oneTimeToken, {
        owner: activeWorkspace.repoOwner.trim(),
        repo: activeWorkspace.repoName.trim(),
        branch: activeWorkspace.repoBranch.trim() || 'main',
      });
      if (!response.ok || !response.result) {
        setVerifyResult(null);
        setErrorMessage(response.error || 'Repository verification failed.');
        return;
      }
      const data = response.result;
      setVerifyResult(data);
      if (Array.isArray(data.workflows)) {
        setWorkflows(data.workflows);
        if (data.workflows[0] && !selectedWorkflowId) {
          setSelectedWorkflowId(String(data.workflows[0].id));
        }
      }
      if (data.defaultBranch && !activeWorkspace.repoBranch.trim()) {
        handleUpdateRepo({ branch: data.defaultBranch });
      }
      setActionsUrl(`${data.htmlUrl}/actions`);
      setStatusMessage(
        `Verified ${data.fullName} (${data.defaultBranch}) · ${data.workflowsCount} ${data.workflowsCount === 1 ? 'workflow' : 'workflows'} found.`
      );
      await fetchRuns();
    } catch {
      setErrorMessage('Network error while checking repository.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handlePushFiles = async (
    commitMessage: string,
    triggerWorkflow: boolean,
    workflowId?: string
  ) => {
    setErrorMessage(null);
    setStatusMessage(null);
    setDeploySteps([]);

    const payloadFiles: Array<{ path: string; content: string; encoding: 'utf8' | 'base64' }> =
      activeDroppedFiles.map((f) => ({
        path: f.repoPath.trim(),
        content: f.content,
        encoding: f.encoding,
      }));

    // Preserve any created folders that do not yet have files inside via .gitkeep
    for (const folder of activeFolders) {
      const cleanFolder = sanitizeDroppedRepoPath(folder);
      if (!cleanFolder) continue;
      const prefix = `${cleanFolder.toLowerCase()}/`;
      const hasFileInside = payloadFiles.some((f) => f.path.toLowerCase().startsWith(prefix));
      if (!hasFileInside) {
        payloadFiles.push({
          path: `${cleanFolder}/.gitkeep`,
          content: '',
          encoding: 'utf8',
        });
      }
    }

    if (payloadFiles.length === 0) {
      setErrorMessage('Create a folder or upload at least one file in the Build tab first.');
      return;
    }
    if (!hasValidRepo) {
      setActiveTab('workflow');
      setErrorMessage('Choose or create a GitHub repository on Workflow first.');
      return;
    }
    if (!hasAnyAuth) {
      setActiveTab('workflow');
      setErrorMessage('Paste your Classic GitHub token on Workflow first.');
      return;
    }

    const activeToken = oneTimeToken.trim();
    setIsDeploying(true);
    try {
      const data = await ghDeployAndBuild(
        activeToken,
        {
          owner: activeWorkspace.repoOwner.trim(),
          repo: activeWorkspace.repoName.trim(),
          branch: activeWorkspace.repoBranch.trim() || 'main',
        },
        {
          triggerWorkflow,
          workflowId,
          commitMessage: commitMessage.trim() || 'Send build files from GitPilot',
          files: payloadFiles,
        }
      );

      if (Array.isArray(data.steps)) setDeploySteps(data.steps);

      if (!data.ok) {
        setErrorMessage(data.error || 'Failed to send files to GitHub.');
        return;
      }

      if (data.actionsUrl || data.repoUrl) {
        setActionsUrl(data.actionsUrl ?? data.repoUrl ?? null);
      }

      setStatusMessage(
        `Sent ${payloadFiles.length} ${payloadFiles.length === 1 ? 'item' : 'items'} to ${activeWorkspace.repoOwner}/${activeWorkspace.repoName}${triggerWorkflow && workflowId ? ' and triggered workflow' : ''}${data.commitSha ? ` (${data.commitSha.slice(0, 7)})` : ''}.`
      );

      await fetchWorkflows(
        activeWorkspace.repoOwner,
        activeWorkspace.repoName,
        activeWorkspace.repoBranch,
        activeToken
      );

      // Always start live Actions polling after push so both `on: push` and dispatched builds pop up automatically
      startTrackingBuild(data.commitSha ?? null, activeToken);

      if (autoClearToken && activeToken) {
        setOneTimeToken('');
      }
    } catch {
      setErrorMessage('Network error while sending files to GitHub.');
    } finally {
      setIsDeploying(false);
    }
  };

  const handleDispatchWorkflow = async (workflowId: string) => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!hasValidRepo) {
      setErrorMessage('Choose or enter a GitHub repository first.');
      return;
    }
    if (!hasAnyAuth) {
      setErrorMessage('Paste your Classic GitHub token first.');
      return;
    }
    if (!workflowId) {
      setErrorMessage('Select a workflow to run.');
      return;
    }

    const activeToken = oneTimeToken.trim();
    setIsDispatching(true);
    try {
      const data = await ghDispatchWorkflow(
        activeToken,
        {
          owner: activeWorkspace.repoOwner.trim(),
          repo: activeWorkspace.repoName.trim(),
          branch: activeWorkspace.repoBranch.trim() || 'main',
        },
        workflowId
      );
      if (!data.ok) {
        setErrorMessage(data.error || 'Failed to dispatch workflow.');
        return;
      }

      if (data.actionsUrl) setActionsUrl(data.actionsUrl);
      setStatusMessage(data.message || 'Dispatched workflow.');

      startTrackingBuild(null, activeToken);

      if (autoClearToken && activeToken) {
        setOneTimeToken('');
      }
    } catch {
      setErrorMessage('Network error while triggering workflow.');
    } finally {
      setIsDispatching(false);
    }
  };

  const handleRerunRun = async (runId: number) => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!hasValidRepo || !hasAnyAuth) return;

    const activeToken = oneTimeToken.trim();
    setIsRerunning(true);
    try {
      const data = await ghRerunWorkflow(
        activeToken,
        {
          owner: activeWorkspace.repoOwner.trim(),
          repo: activeWorkspace.repoName.trim(),
          branch: activeWorkspace.repoBranch.trim() || 'main',
        },
        runId
      );
      if (!data.ok) {
        setErrorMessage(data.error || 'Could not restart failed build.');
        return;
      }
      setStatusMessage(data.message || 'Re-run started on GitHub Actions.');
      startTrackingBuild(trackedRun?.fullSha ?? null, activeToken);
    } catch {
      setErrorMessage('Network error while restarting workflow run.');
    } finally {
      setIsRerunning(false);
    }
  };

  const handleDownloadArtifact = async (artifact: GitHubArtifact) => {
    setErrorMessage(null);
    setDownloadingKey(`art-${artifact.id}`);
    try {
      const result = await ghDownloadArtifact(
        oneTimeToken,
        {
          owner: activeWorkspace.repoOwner.trim(),
          repo: activeWorkspace.repoName.trim(),
          branch: activeWorkspace.repoBranch.trim() || 'main',
        },
        artifact
      );

      if (!result.ok || !result.blob) {
        setErrorMessage(result.error || 'Failed to download build artifact.');
        return;
      }

      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setErrorMessage('Network error while downloading artifact.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadReleaseAsset = async (asset: GitHubReleaseAsset) => {
    setErrorMessage(null);
    setDownloadingKey(`rel-${asset.id}`);
    try {
      const result = await ghDownloadReleaseAsset(
        oneTimeToken,
        {
          owner: activeWorkspace.repoOwner.trim(),
          repo: activeWorkspace.repoName.trim(),
          branch: activeWorkspace.repoBranch.trim() || 'main',
        },
        asset
      );

      if (!result.ok || !result.blob) {
        setErrorMessage(result.error || 'Failed to download release asset.');
        return;
      }

      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setErrorMessage('Network error while downloading release asset.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadUnifiedItem = async (item: UnifiedDownloadItem) => {
    if (item.kind === 'artifact') {
      await handleDownloadArtifact(item.artifact);
    } else {
      await handleDownloadReleaseAsset(item.asset);
    }
  };

  const handleCreateWorkspace = (
    label: string,
    repoOwner: string,
    repoName: string,
    repoBranch: string
  ) => {
    const newWs: SavedWorkspace = {
      id: `ws-${Date.now()}`,
      label,
      updatedAt: new Date().toISOString(),
      repoOwner: repoOwner || activeWorkspace.repoOwner,
      repoName,
      repoBranch: repoBranch || 'main',
    };
    setWorkspaces((prev) => [newWs, ...prev]);
    setActiveWorkspaceId(newWs.id);
    setVerifyResult(null);
    setWorkflows([]);
    setSelectedWorkflowId('');
    setRuns([]);
    setLatestRelease(null);
    setLatestJobs([]);
    setTrackedCommitSha(null);
    setIsWatchingForRun(false);
    setDismissedBannerRunId(null);
    setDeploySteps([]);
    setStatusMessage(`Switched to workspace "${label}".`);
    setErrorMessage(null);
  };

  const handleSelectWorkspace = (id: string) => {
    setActiveWorkspaceId(id);
    setVerifyResult(null);
    setWorkflows([]);
    setSelectedWorkflowId('');
    setRuns([]);
    setLatestRelease(null);
    setLatestJobs([]);
    setTrackedCommitSha(null);
    setIsWatchingForRun(false);
    setDismissedBannerRunId(null);
    setDeploySteps([]);
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleDeleteWorkspace = (id: string) => {
    if (workspaces.length <= 1) return;
    const removedIds = new Set((droppedFilesByWorkspace[id] ?? []).map((f) => f.id));
    const remaining = workspaces.filter((w) => w.id !== id);
    setWorkspaces(remaining);
    setDroppedFilesByWorkspace((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setFoldersByWorkspace((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setAiReportsByFileId((prev) => {
      const next = { ...prev };
      for (const fid of removedIds) delete next[fid];
      return next;
    });
    setPreFixByFileId((prev) => {
      const next = { ...prev };
      for (const fid of removedIds) delete next[fid];
      return next;
    });
    if (activeWorkspace.id === id) {
      setActiveWorkspaceId(remaining[0].id);
    }
  };

  const headerRepoChip =
    activeWorkspace.repoOwner && activeWorkspace.repoName
      ? `${activeWorkspace.repoOwner}/${activeWorkspace.repoName}`
      : activeWorkspace.label;

  return (
    <div className="min-h-screen text-slate-100 flex flex-col">
      {/* Compact Phone-First Header with 4 Plain-English Tabs Directly Under GitPilot */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0D1422]/95 backdrop-blur-md shrink-0">
        {/* Row 1: GitPilot Brand + Workspace Switcher */}
        <div className="max-w-5xl mx-auto h-12 sm:h-13 px-3 sm:px-5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveTab('workflow')}
            className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-md"
          >
            <img
              src="./icon.svg"
              alt=""
              aria-hidden="true"
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-md shrink-0"
            />
            <div className="flex flex-col leading-tight min-w-0">
              <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-100 leading-none">
                GitPilot
              </span>
              <span className="text-[10px] font-medium text-slate-400 leading-tight mt-0.5 truncate">
                by Pherem Sicario
              </span>
            </div>
          </button>

          <div className="flex items-center gap-1.5 min-w-0">
            <ShareAppButton compact />
            <button
              type="button"
              onClick={() => setShowWorkspacesModal(true)}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0B111B] border border-slate-800 hover:border-sky-500/60 text-[11px] sm:text-xs font-mono text-sky-300 transition-colors min-w-0 max-w-[140px] sm:max-w-[220px]"
              title="Switch or add workspace"
            >
              <FolderGit2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{headerRepoChip}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>
          </div>
        </div>

        {/* Row 2: 4 Clean Tabs Lined Up Tightly Across Directly Under GitPilot */}
        <nav
          aria-label="Workspace Tabs"
          className="border-t border-slate-800/80 bg-[#0B111B]/80"
        >
          <div className="max-w-5xl mx-auto px-2 sm:px-5 flex items-center gap-0.5 sm:gap-1 overflow-x-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative min-h-[42px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 text-xs sm:text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-sky-300 border-sky-400 bg-slate-800/45'
                      : 'text-slate-400 border-transparent hover:text-slate-100 hover:bg-slate-800/25'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {item.id === 'build' && activeDroppedFiles.length > 0 && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        stagedCheckSummary.totalErrors > 0 ? 'text-red-400' : 'text-sky-400'
                      }`}
                    >
                      ({activeDroppedFiles.length})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Cross-Tab Live Build Alert Banner (visible on Repo, Build & Help while tracking or completed) */}
      {activeTab !== 'workflow' &&
        (isWatchingForRun || trackedCommitSha !== null || hasActiveRun) &&
        dismissedBannerRunId !== (trackedRun?.id ?? -1) && (
          <LiveBuildAlertBanner
            trackedRun={trackedRun}
            latestRelease={latestRelease}
            isWatchingForRun={isWatchingForRun}
            isRerunning={isRerunning}
            downloadingKey={downloadingKey}
            hasAnyAuth={hasAnyAuth}
            onDownloadItem={handleDownloadUnifiedItem}
            onRerunRun={handleRerunRun}
            onOpenWorkflow={() => setActiveTab('workflow')}
            onDismiss={() => setDismissedBannerRunId(trackedRun?.id ?? -1)}
          />
        )}

      {/* Compact Cellphone-Sized Main Viewport */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5">
        {activeTab === 'workflow' && (
          <LaunchpadView
            workspaceLabel={activeWorkspace.label}
            droppedFiles={activeDroppedFiles}
            onDeleteDroppedFile={handleDeleteDroppedFile}
            onGoToRepo={() => setActiveTab('repo')}
            repoOwner={activeWorkspace.repoOwner}
            repoName={activeWorkspace.repoName}
            repoBranch={activeWorkspace.repoBranch}
            onUpdateRepo={handleUpdateRepo}
            oneTimeToken={oneTimeToken}
            onChangeToken={setOneTimeToken}
            autoClearToken={autoClearToken}
            onToggleAutoClear={setAutoClearToken}
            hasServerToken={hasServerToken}
            githubUserLogin={githubUserLogin}
            userRepos={userRepos}
            isLoadingRepos={isLoadingRepos}
            isCreatingRepo={isCreatingRepo}
            onLoadRepos={() => void handleLoadRepos(false)}
            onCreateRepo={handleCreateRepo}
            workflows={workflows}
            selectedWorkflowId={selectedWorkflowId}
            onSelectWorkflowId={setSelectedWorkflowId}
            isLoadingWorkflows={isLoadingWorkflows}
            onLoadWorkflows={() =>
              fetchWorkflows(
                activeWorkspace.repoOwner,
                activeWorkspace.repoName,
                activeWorkspace.repoBranch
              )
            }
            verifyResult={verifyResult}
            deploySteps={deploySteps}
            runs={runs}
            trackedRun={trackedRun}
            latestRelease={latestRelease}
            latestJobs={latestJobs}
            trackedCommitSha={trackedCommitSha}
            isWatchingForRun={isWatchingForRun}
            isLoadingJobs={isLoadingJobs}
            isRerunning={isRerunning}
            downloadingKey={downloadingKey}
            actionsUrl={actionsUrl}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            isVerifying={isVerifying}
            isDeploying={isDeploying}
            isDispatching={isDispatching}
            isLoadingRuns={isLoadingRuns}
            isPolling={isPolling}
            stagedCheckSummary={stagedCheckSummary}
            undoableFixCount={undoableFixCount}
            isBatchScanning={isBatchScanning}
            batchScanProgress={batchScanProgress}
            batchScanError={batchScanError}
            onScanAllFiles={handleScanAllStagedFiles}
            onApplyAllAiFixes={handleApplyAllAiFixes}
            onUndoAllFixes={handleUndoAllFixes}
            onVerifyRepo={handleVerifyRepo}
            onPushFiles={handlePushFiles}
            onDispatchWorkflow={handleDispatchWorkflow}
            onRerunRun={handleRerunRun}
            onRefreshRuns={() => void fetchRuns()}
            onDownloadArtifact={handleDownloadArtifact}
            onDownloadItem={handleDownloadUnifiedItem}
          />
        )}

        {activeTab === 'repo' && (
          <RepoBrowserView
            repoOwner={activeWorkspace.repoOwner}
            repoName={activeWorkspace.repoName}
            repoBranch={activeWorkspace.repoBranch}
            hasAnyAuth={hasAnyAuth}
            oneTimeToken={oneTimeToken}
            folderPresets={folderPresets}
            onChangeFolderPresets={handleChangeFolderPresets}
            onGoToPush={() => setActiveTab('workflow')}
            onCommitSuccess={(sha) => startTrackingBuild(sha ?? null)}
          />
        )}

        {activeTab === 'build' && (
          <DropZoneView
            workspaceLabel={activeWorkspace.label}
            droppedFiles={activeDroppedFiles}
            stagedFolders={activeFolders}
            repoOwner={activeWorkspace.repoOwner}
            repoName={activeWorkspace.repoName}
            repoBranch={activeWorkspace.repoBranch}
            workflows={workflows}
            selectedWorkflowId={selectedWorkflowId}
            onSelectWorkflowId={setSelectedWorkflowId}
            hasAnyAuth={hasAnyAuth}
            isDeploying={isDeploying}
            deploySteps={deploySteps}
            actionsUrl={actionsUrl}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            stagedCheckSummary={stagedCheckSummary}
            aiReportsByFileId={aiReportsByFileId}
            preFixByFileId={preFixByFileId}
            isBatchScanning={isBatchScanning}
            batchScanProgress={batchScanProgress}
            batchScanError={batchScanError}
            onStoreAiReport={handleStoreAiReport}
            onScanAllFiles={handleScanAllStagedFiles}
            onApplyFixToFile={handleApplyFixToFile}
            onUndoFixOnFile={handleUndoFixOnFile}
            onApplyAllAiFixes={handleApplyAllAiFixes}
            onUndoAllFixes={handleUndoAllFixes}
            folderPresets={folderPresets}
            onChangeFolderPresets={handleChangeFolderPresets}
            onCreateFolder={handleCreateFolder}
            onDeleteFolder={handleDeleteFolder}
            onAddDroppedFiles={handleAddDroppedFiles}
            onUpdateDroppedFile={handleUpdateDroppedFile}
            onDeleteDroppedFile={handleDeleteDroppedFile}
            onClearDroppedFiles={handleClearDroppedFiles}
            onPushFiles={handlePushFiles}
            onGoToWorkflow={() => setActiveTab('workflow')}
          />
        )}

        {activeTab === 'help' && (
          <HelpView onNavigate={(tab) => setActiveTab(tab)} />
        )}
      </main>

      {/* Creator Attribution & Copyright Footer */}
      <footer className="border-t border-slate-800/80 bg-[#0B111B]/80 shrink-0">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 py-3 flex flex-col sm:flex-row items-center justify-between gap-1 text-[11px] text-slate-400">
          <div className="font-medium text-slate-300">
            GitPilot <span className="text-slate-600">·</span> Created by{' '}
            <span className="text-sky-300 font-semibold">Pherem Sicario</span>
          </div>
          <div className="text-slate-500">
            © 2026 Pherem Sicario. All rights reserved.
          </div>
        </div>
      </footer>

      {showWorkspacesModal && (
        <WorkspacesModal
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspace.id}
          onSelectWorkspace={handleSelectWorkspace}
          onCreateWorkspace={handleCreateWorkspace}
          onDeleteWorkspace={handleDeleteWorkspace}
          onClose={() => setShowWorkspacesModal(false)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
