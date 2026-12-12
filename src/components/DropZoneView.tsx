import { PagedFiles } from './PagedFiles';
import React, { useMemo, useRef, useState } from 'react';
import {
  UploadCloud,
  FolderArchive,
  Trash2,
  FileText,
  FileCode2,
  File as FileIcon,
  Plus,
  Rocket,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ClipboardPaste,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Sparkles,
  Wand2,
  Undo2,
  Loader2,
  Folder,
  FolderPlus,
  FolderOpen,
  ChevronRight,
  X,
} from 'lucide-react';
import type {
  CachedCodeCheckEntry,
  CodeCheckReport,
  DroppedProjectFile,
  GitHubDeployStep,
  GitHubWorkflowInfo,
  StagedCodeCheckSummary,
} from '../types/builder';
import {
  MAX_BINARY_BYTES,
  MAX_FILES,
  MAX_TEXT_BYTES,
  MAX_TOTAL_BYTES,
  MAX_ZIP_BYTES,
  formatBytes,
} from '../lib/fileLimits';
import { getCodeContentSignature, runLocalCodeCheck } from '../lib/codeChecker';
import {
  exportDroppedFilesAsZip,
  importAnyZipToDropZone,
  readDroppedFile,
  sanitizeDroppedRepoPath,
} from '../lib/zipTools';
import { CodeCheckerPanel } from './CodeCheckerPanel';
import { FolderPresetsBar } from './FolderPresetsBar';

interface DropZoneViewProps {
  workspaceLabel: string;
  droppedFiles: DroppedProjectFile[];
  stagedFolders: string[];
  repoOwner: string;
  repoName: string;
  repoBranch: string;
  workflows: GitHubWorkflowInfo[];
  selectedWorkflowId: string;
  onSelectWorkflowId: (id: string) => void;
  hasAnyAuth: boolean;
  isDeploying: boolean;
  deploySteps: GitHubDeployStep[];
  actionsUrl: string | null;
  statusMessage: string | null;
  errorMessage: string | null;
  stagedCheckSummary: StagedCodeCheckSummary;
  aiReportsByFileId: Record<string, CachedCodeCheckEntry>;
  preFixByFileId: Record<string, string>;
  isBatchScanning: boolean;
  batchScanProgress: { done: number; total: number } | null;
  batchScanError: string | null;
  onStoreAiReport: (fileId: string, signature: string, report: CodeCheckReport) => void;
  onScanAllFiles: () => Promise<void>;
  onApplyFixToFile: (fileId: string, fixedCode: string) => void;
  onUndoFixOnFile: (fileId: string) => void;
  onApplyAllAiFixes: () => void;
  onUndoAllFixes: () => void;
  folderPresets: string[];
  onChangeFolderPresets: (next: string[]) => void;
  onCreateFolder: (folderPath: string) => string | null;
  onDeleteFolder: (folderPath: string) => void;
  onAddDroppedFiles: (files: DroppedProjectFile[]) => void;
  onUpdateDroppedFile: (id: string, patch: { repoPath?: string; content?: string }) => void;
  onDeleteDroppedFile: (id: string) => void;
  onClearDroppedFiles: () => void;
  onPushFiles: (commitMessage: string, triggerWorkflow: boolean, workflowId?: string) => void;
  onGoToWorkflow: () => void;
}

export function DropZoneView({
  workspaceLabel,
  droppedFiles,
  stagedFolders,
  repoOwner,
  repoName,
  repoBranch,
  workflows,
  selectedWorkflowId,
  onSelectWorkflowId,
  hasAnyAuth,
  isDeploying,
  deploySteps,
  actionsUrl,
  statusMessage,
  errorMessage,
  stagedCheckSummary,
  aiReportsByFileId,
  preFixByFileId,
  isBatchScanning,
  batchScanProgress,
  batchScanError,
  onStoreAiReport,
  onScanAllFiles,
  onApplyFixToFile,
  onUndoFixOnFile,
  onApplyAllAiFixes,
  onUndoAllFixes,
  folderPresets,
  onChangeFolderPresets,
  onCreateFolder,
  onDeleteFolder,
  onAddDroppedFiles,
  onUpdateDroppedFile,
  onDeleteDroppedFile,
  onClearDroppedFiles,
  onPushFiles,
  onGoToWorkflow,
}: DropZoneViewProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [dragHoverFolder, setDragHoverFolder] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const [activeFolder, setActiveFolder] = useState('');
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [newFolderInput, setNewFolderInput] = useState('');

  const [newBlankPath, setNewBlankPath] = useState('');
  const [expandedFileId, setExpandedFileId] = useState<string | null>(null);
  const [checkerFileId, setCheckerFileId] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('Send build files from GitPilot');
  const [triggerWorkflow, setTriggerWorkflow] = useState(true);
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const anyFileInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const totalBytes = droppedFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
  const hasValidRepo = repoOwner.trim().length > 0 && repoName.trim().length > 0;
  const undoableCount = Object.keys(preFixByFileId).filter((id) =>
    droppedFiles.some((f) => f.id === id)
  ).length;

  // Combine explicitly created folders with any folders implied by uploaded file paths
  const allFolders = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of stagedFolders) {
      const clean = sanitizeDroppedRepoPath(folder);
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    }
    for (const file of droppedFiles) {
      const idx = file.repoPath.lastIndexOf('/');
      if (idx > 0) {
        const dir = sanitizeDroppedRepoPath(file.repoPath.slice(0, idx));
        if (dir && !map.has(dir.toLowerCase())) {
          map.set(dir.toLowerCase(), dir);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [stagedFolders, droppedFiles]);

  const fileCountByFolder = useMemo(() => {
    const counts: Record<string, number> = Object.create(null);
    const folders = new Map(allFolders.map((path) => [path.toLowerCase(), path]));
    for (const file of droppedFiles) {
      let dir = file.repoPath.toLowerCase();
      if (!dir.includes('/')) counts[''] = (counts[''] ?? 0) + 1;
      while (dir.includes('/')) {
        dir = dir.slice(0, dir.lastIndexOf('/'));
        const folder = folders.get(dir);
        if (folder) counts[folder] = (counts[folder] ?? 0) + 1;
      }
    }
    return counts;
  }, [allFolders, droppedFiles]);

  const emptyCreatedFolders = useMemo(
    () => stagedFolders.filter((folder) => (fileCountByFolder[folder] ?? 0) === 0),
    [stagedFolders, fileCountByFolder]
  );

  // Merge repo-detected workflows with any workflow files currently staged in Build
  const availableWorkflowChoices = useMemo(() => {
    const items: Array<{ id: string; label: string }> = workflows.map((w) => ({
      id: String(w.id),
      label: `${w.name} (${w.fileName})`,
    }));
    const seenFiles = new Set(workflows.map((w) => w.fileName.toLowerCase()));
    for (const file of droppedFiles) {
      const p = file.repoPath.trim();
      if (p.startsWith('.github/workflows/') && /\.ya?ml$/i.test(p)) {
        const fileName = p.slice('.github/workflows/'.length);
        if (fileName && !fileName.includes('/') && !seenFiles.has(fileName.toLowerCase())) {
          seenFiles.add(fileName.toLowerCase());
          items.push({ id: fileName, label: `${fileName} (staged)` });
        }
      }
    }
    return items;
  }, [workflows, droppedFiles]);

  const activeWorkflowChoice =
    availableWorkflowChoices.find((c) => c.id === selectedWorkflowId)?.id ??
    availableWorkflowChoices[0]?.id ??
    '';

  const handleCreateAndOpenFolder = (rawName: string, isPreset = false) => {
    setLocalError(null);
    const combined =
      !isPreset && activeFolder && !rawName.includes('/')
        ? `${activeFolder}/${rawName}`
        : rawName;
    const created = onCreateFolder(combined);
    if (!created) {
      setLocalError('Enter a valid folder name (for example: libs, SC, src, or UI).');
      return;
    }
    setActiveFolder(created);
    setNewFolderInput('');
    setLocalStatus(
      `Created folder "${created}/" and opened it. Pick or drop files below to add them inside.`
    );
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleCreateAndOpenFolder(newFolderInput, false);
  };

  const ingestFileList = async (list: FileList | null, targetFolderOverride?: string) => {
    if (!list || list.length === 0) return;
    setLocalError(null);
    setLocalStatus(null);
    setIsProcessing(true);

    const targetDir = targetFolderOverride !== undefined ? targetFolderOverride : activeFolder;

    try {
      const filesArray = Array.from(list);
      const collected: DroppedProjectFile[] = [];
      let skippedCount = 0;

      for (const file of filesArray) {
        if (file.name.toLowerCase().endsWith('.zip')) {
          const result = await importAnyZipToDropZone(file);
          for (const extracted of result.files) {
            const finalPath = targetDir.trim()
              ? sanitizeDroppedRepoPath(`${targetDir}/${extracted.repoPath}`)
              : extracted.repoPath;
            collected.push({ ...extracted, repoPath: finalPath || extracted.repoPath });
          }
          skippedCount += result.skippedCount;
        } else {
          const parsed = await readDroppedFile(file, targetDir);
          collected.push(parsed);
        }
      }

      if (collected.length === 0) {
        setLocalError('No valid files were added.');
        return;
      }

      onAddDroppedFiles(collected);

      // Auto-scan newly uploaded text files immediately and auto-open first file with errors
      let uploadedTextCount = 0;
      let uploadedErrors = 0;
      let uploadedWarnings = 0;
      let firstErrorFileId: string | null = null;

      for (const item of collected) {
        if (item.encoding === 'utf8') {
          uploadedTextCount += 1;
          const report = runLocalCodeCheck(item.repoPath, item.content);
          const errs = report.issues.filter((i) => i.severity === 'error').length;
          const warns = report.issues.filter((i) => i.severity === 'warning').length;
          uploadedErrors += errs;
          uploadedWarnings += warns;
          if (errs > 0 && !firstErrorFileId) {
            firstErrorFileId = item.id;
          }
        }
      }

      if (firstErrorFileId) {
        setCheckerFileId(firstErrorFileId);
      }

      const folderNote = targetDir ? ` into ${targetDir}/` : '';
      const skipNote = skippedCount > 0 ? ` · Skipped ${skippedCount} cache entries` : '';
      const scanSummary =
        uploadedTextCount > 0
          ? uploadedErrors > 0
            ? ` Auto-scan found ${uploadedErrors} ${uploadedErrors === 1 ? 'error' : 'errors'}${uploadedWarnings > 0 ? ` and ${uploadedWarnings} ${uploadedWarnings === 1 ? 'warning' : 'warnings'}` : ''} — tap Scan All with AI for 1-tap fixes.`
            : uploadedWarnings > 0
            ? ` Auto-scan found 0 errors and ${uploadedWarnings} ${uploadedWarnings === 1 ? 'warning' : 'warnings'}.`
            : ' Auto-scan passed with 0 local errors.'
          : '';

      setLocalStatus(
        `Added ${collected.length} ${collected.length === 1 ? 'file' : 'files'}${folderNote}${skipNote}.${scanSummary}`
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to read uploaded files.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAddBlankFile = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const trimmed = newBlankPath.trim();
    const combined = activeFolder && !trimmed.includes('/') ? `${activeFolder}/${trimmed}` : trimmed;
    const safePath = sanitizeDroppedRepoPath(combined);
    if (!safePath) {
      setLocalError('Enter a valid file name (for example: Main.cs or src/index.ts).');
      return;
    }

    const newEntry: DroppedProjectFile = {
      id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      repoPath: safePath,
      fileName: safePath.split('/').pop() || safePath,
      content: '',
      encoding: 'utf8',
      sizeBytes: 0,
      mimeType: 'text/plain',
    };

    onAddDroppedFiles([newEntry]);
    setCheckerFileId(null);
    setExpandedFileId(newEntry.id);
    setNewBlankPath('');
    setLocalStatus(`Created blank file ${safePath}. Paste or type code below to auto-scan.`);
  };

  const handlePasteIntoFile = async (file: DroppedProjectFile) => {
    setLocalError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        setLocalStatus('Clipboard is empty.');
        return;
      }
      onUpdateDroppedFile(file.id, { content: text });
      const report = runLocalCodeCheck(file.repoPath, text);
      const errs = report.issues.filter((i) => i.severity === 'error').length;
      if (errs > 0) {
        setCheckerFileId(file.id);
        setLocalStatus(
          `Pasted into ${file.repoPath}. Auto-scan found ${errs} ${errs === 1 ? 'error' : 'errors'}.`
        );
      } else {
        setLocalStatus(`Pasted into ${file.repoPath}. Auto-scan found 0 local errors.`);
      }
    } catch {
      setLocalStatus('Tap inside the editor box and use your phone Paste menu.');
    }
  };

  const handleExportZip = async () => {
    if (droppedFiles.length === 0) return;
    setIsExportingZip(true);
    try {
      await exportDroppedFilesAsZip(droppedFiles, repoName || workspaceLabel || 'gitpilot-build');
    } finally {
      setIsExportingZip(false);
    }
  };

  const hasStagedErrors = stagedCheckSummary.totalErrors > 0;
  const hasFixableFiles = stagedCheckSummary.fixableFiles.length > 0;
  const canSendBuild = droppedFiles.length > 0 || stagedFolders.length > 0;
  const activeBreadcrumbs = activeFolder ? activeFolder.split('/') : [];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-100">
            Build &amp; Code Checker
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Create folders like <span className="font-mono text-amber-300">libs</span> or{' '}
            <span className="font-mono text-amber-300">SC</span>, tap a folder to drop files inside, auto-scan for errors, and send to your repo build.
          </p>
        </div>

        {droppedFiles.length > 0 && (
          <button
            type="button"
            disabled={isExportingZip}
            onClick={handleExportZip}
            className="min-h-[40px] inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-[#111827] border border-slate-800 rounded-md hover:border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderArchive className="w-4 h-4 text-amber-400" />
            {isExportingZip ? 'Zipping...' : 'Download .zip'}
          </button>
        )}
      </div>

      {/* Build Folders Panel (Create Folder + 1-Tap Presets + Tap-to-Open Folder Selector) */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Folder className="w-4 h-4 text-amber-400 shrink-0" />
              Build Folders
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Tap a folder to open it before picking or dropping files inside.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowCreateFolder((v) => !v)}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showCreateFolder
                ? 'text-sky-300 bg-sky-500/15 border-sky-500/45'
                : 'text-slate-100 bg-[#0B111B] border-slate-700 hover:border-sky-500/60'
            }`}
          >
            <FolderPlus className="w-4 h-4 text-amber-400" />
            Create Folder
          </button>
        </div>

        {/* Customizable 1-Tap Quick Folder Presets (with Gear Editor) */}
        <FolderPresetsBar
          presets={folderPresets}
          onChangePresets={onChangeFolderPresets}
          existingFolders={allFolders}
          activeFolder={activeFolder}
          label="Quick add folder:"
          onSelectPreset={(preset) => {
            const exists = allFolders.some((f) => f.toLowerCase() === preset.toLowerCase());
            if (exists) {
              const matched =
                allFolders.find((f) => f.toLowerCase() === preset.toLowerCase()) ?? preset;
              setActiveFolder(matched);
              setLocalStatus(`Opened folder "${matched}/". Files you upload will go inside.`);
            } else {
              handleCreateAndOpenFolder(preset, true);
            }
          }}
        />

        {/* Custom Folder Name Creator */}
        {showCreateFolder && (
          <form
            onSubmit={handleCreateFolderSubmit}
            className="pt-3 border-t border-slate-800 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-300 font-medium">
                Custom folder name {activeFolder ? `(inside ${activeFolder}/ or use path/sub)` : ''}
              </span>
              <button
                type="button"
                onClick={() => setShowCreateFolder(false)}
                aria-label="Close custom folder form"
                className="text-slate-400 hover:text-slate-100 p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newFolderInput}
                onChange={(e) => setNewFolderInput(e.target.value)}
                placeholder="e.g. libs, SC, Plugins/Data, Assets"
                className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 transition-colors whitespace-nowrap"
              >
                <FolderPlus className="w-4 h-4" />
                Add &amp; Open Folder
              </button>
            </div>
          </form>
        )}

        {/* Active Folder List (Tap to Open / Desktop Drop Directly Onto Folder) */}
        {allFolders.length > 0 && (
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <nav aria-label="Selected build folder" className="flex flex-wrap items-center gap-1 font-mono">
                <button
                  type="button"
                  onClick={() => setActiveFolder('')}
                  className={`min-h-[34px] px-2 rounded transition-colors ${
                    activeFolder === ''
                      ? 'text-sky-300 font-semibold bg-sky-500/10'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Root
                </button>
                {activeBreadcrumbs.map((seg, idx) => {
                  const crumbPath = activeBreadcrumbs.slice(0, idx + 1).join('/');
                  const isLast = idx === activeBreadcrumbs.length - 1;
                  return (
                    <React.Fragment key={crumbPath}>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      <button
                        type="button"
                        onClick={() => setActiveFolder(crumbPath)}
                        className={`min-h-[34px] px-2 rounded transition-colors ${
                          isLast
                            ? 'text-sky-300 font-semibold bg-sky-500/10'
                            : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {seg}
                      </button>
                    </React.Fragment>
                  );
                })}
              </nav>

              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {allFolders.length} {allFolders.length === 1 ? 'folder' : 'folders'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setActiveFolder('')}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragHoverFolder('');
                }}
                onDragLeave={() => setDragHoverFolder(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragHoverFolder(null);
                  setActiveFolder('');
                  ingestFileList(e.dataTransfer.files, '');
                }}
                className={`min-h-[44px] px-3 py-2 rounded-md border text-left flex items-center justify-between gap-2 transition-colors ${
                  dragHoverFolder === ''
                    ? 'bg-sky-500/15 border-sky-400'
                    : activeFolder === ''
                    ? 'bg-sky-500/10 border-sky-500/50 text-sky-200'
                    : 'bg-[#0B111B] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0 font-mono text-xs">
                  {activeFolder === '' ? (
                    <FolderOpen className="w-4 h-4 text-sky-400 shrink-0" />
                  ) : (
                    <Folder className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span className="truncate font-medium">Root (/)</span>
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                  {fileCountByFolder[''] ?? 0} {(fileCountByFolder[''] ?? 0) === 1 ? 'file' : 'files'}
                </span>
              </button>

              {allFolders.map((folder) => {
                const isSelected = activeFolder.toLowerCase() === folder.toLowerCase();
                const count = fileCountByFolder[folder] ?? 0;
                const isCreatedExplicitly = stagedFolders.some(
                  (f) => f.toLowerCase() === folder.toLowerCase()
                );

                return (
                  <div
                    key={folder}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragHoverFolder(folder);
                    }}
                    onDragLeave={() => setDragHoverFolder(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragHoverFolder(null);
                      setActiveFolder(folder);
                      ingestFileList(e.dataTransfer.files, folder);
                    }}
                    className={`min-h-[44px] rounded-md border flex items-center justify-between gap-1 transition-colors ${
                      dragHoverFolder === folder
                        ? 'bg-sky-500/15 border-sky-400'
                        : isSelected
                        ? 'bg-sky-500/10 border-sky-500/50'
                        : 'bg-[#0B111B] border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveFolder(folder)}
                      className="flex-1 min-w-0 min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0 font-mono text-xs">
                        {isSelected ? (
                          <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span
                          className={`truncate ${
                            isSelected ? 'text-sky-200 font-semibold' : 'text-slate-100'
                          }`}
                        >
                          {folder}/
                        </span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                        {count} {count === 1 ? 'file' : 'files'}
                      </span>
                    </button>

                    {isCreatedExplicitly && count === 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteFolder(folder);
                          if (isSelected) setActiveFolder('');
                          setLocalStatus(`Removed empty folder "${folder}/".`);
                        }}
                        aria-label={`Remove empty folder ${folder}`}
                        title={`Remove empty folder ${folder}`}
                        className="min-h-[38px] min-w-[38px] mr-1 inline-flex items-center justify-center rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Context-Aware Upload Drop Surface */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          ingestFileList(e.dataTransfer.files);
        }}
        className={`bg-[#111827] border rounded-lg p-3.5 sm:p-5 transition-colors space-y-4 ${
          isDragging ? 'border-sky-400 bg-sky-500/5' : 'border-slate-800'
        }`}
      >
        <div className="flex flex-col items-center text-center py-4 px-3 rounded-md border border-dashed border-slate-700 bg-[#0B111B] space-y-3">
          <UploadCloud className={`w-8 h-8 ${isDragging ? 'text-sky-400' : 'text-slate-400'}`} />
          <div className="space-y-1 max-w-lg">
            <div className="text-sm font-semibold text-slate-100">
              {isProcessing
                ? 'Reading, unpacking & auto-scanning...'
                : activeFolder
                ? `Drop or pick files into ${activeFolder}/`
                : 'Drop or pick code files or a .zip folder'}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {activeFolder ? (
                <>
                  Active destination:{' '}
                  <span className="font-mono text-amber-300 font-medium">{activeFolder}/</span> ·
                  Auto-scanned for errors on upload.{' '}
                  <button
                    type="button"
                    onClick={() => setActiveFolder('')}
                    className="text-sky-400 hover:text-sky-300 underline underline-offset-2 ml-1"
                  >
                    Switch to Root
                  </button>
                </>
              ) : (
                'Every uploaded text file is scanned automatically for errors so you can fix issues before sending to your repo build.'
              )}
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Up to {formatBytes(MAX_TEXT_BYTES)} per text file and {formatBytes(MAX_BINARY_BYTES)} per binary file.
              {' '}Each ZIP can be up to {formatBytes(MAX_ZIP_BYTES)} with {MAX_FILES} files
              {' '}and {formatBytes(MAX_TOTAL_BYTES)} extracted.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => anyFileInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <UploadCloud className="w-4 h-4" />
              {activeFolder ? `Pick Files into ${activeFolder}/` : 'Pick Code Files'}
            </button>

            <button
              type="button"
              disabled={isProcessing}
              onClick={() => zipInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-md hover:bg-amber-500/20 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <FolderArchive className="w-4 h-4" />
              Upload .zip Archive
            </button>
          </div>
        </div>

        <input
          ref={anyFileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            ingestFileList(e.target.files);
            e.target.value = '';
          }}
        />

        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          className="hidden"
          onChange={(e) => {
            ingestFileList(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Create Blank Custom File Inside Active Folder */}
        <form onSubmit={handleAddBlankFile} className="space-y-1 text-xs">
          <span className="block text-slate-400">
            Or create a new blank file {activeFolder ? `inside ${activeFolder}/` : 'at repo root'} to paste &amp; scan code
          </span>
          <div className="flex gap-2">
            <input
              type="text"
              value={newBlankPath}
              onChange={(e) => setNewBlankPath(e.target.value)}
              placeholder={
                activeFolder
                  ? `e.g. Helper.cs (saves to ${activeFolder}/Helper.cs)`
                  : 'e.g. Main.cs, src/app.ts, .github/workflows/build.yml'
              }
              className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium text-slate-200 bg-[#0B111B] border border-slate-700 rounded-md hover:border-sky-500/60 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add File
            </button>
          </div>
        </form>

        {localStatus && (
          <div className="p-3 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{localStatus}</span>
          </div>
        )}

        {localError && (
          <div className="p-3 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{localError}</span>
          </div>
        )}
      </section>

      {/* Auto-Scan Workflow Code Checker Bar */}
      {droppedFiles.length > 0 && stagedCheckSummary.textFileCount > 0 && (
        <section
          className={`bg-[#111827] border rounded-lg p-3.5 sm:p-4 space-y-3 ${
            hasStagedErrors ? 'border-red-500/40' : 'border-slate-800'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {hasStagedErrors ? (
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                <span className="font-semibold text-slate-100">Workflow Code Checker</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-400 font-mono text-[11px] tabular-nums">
                  {stagedCheckSummary.aiScannedCount > 0
                    ? `AI scanned ${stagedCheckSummary.aiScannedCount}/${stagedCheckSummary.textFileCount}`
                    : `Auto-scanned ${stagedCheckSummary.textFileCount} ${stagedCheckSummary.textFileCount === 1 ? 'file' : 'files'}`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
                <span className={hasStagedErrors ? 'text-red-400 font-semibold' : 'text-emerald-400'}>
                  {stagedCheckSummary.totalErrors}{' '}
                  {stagedCheckSummary.totalErrors === 1 ? 'error' : 'errors'}
                </span>
                <span
                  className={
                    stagedCheckSummary.totalWarnings > 0 ? 'text-amber-400' : 'text-slate-500'
                  }
                >
                  {stagedCheckSummary.totalWarnings}{' '}
                  {stagedCheckSummary.totalWarnings === 1 ? 'warning' : 'warnings'}
                </span>
                <span
                  className={
                    stagedCheckSummary.fixableFiles.length > 0 ? 'text-sky-300' : 'text-slate-500'
                  }
                >
                  {stagedCheckSummary.fixableFiles.length} AI{' '}
                  {stagedCheckSummary.fixableFiles.length === 1 ? 'fix' : 'fixes'} ready
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBatchScanning}
                onClick={onScanAllFiles}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-sky-300 bg-sky-500/15 border border-sky-500/40 rounded-md hover:bg-sky-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isBatchScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {isBatchScanning && batchScanProgress
                  ? `Scanning ${batchScanProgress.done}/${batchScanProgress.total}...`
                  : 'Scan All with AI'}
              </button>

              {hasFixableFiles && (
                <button
                  type="button"
                  onClick={() => {
                    onApplyAllAiFixes();
                    setLocalStatus(
                      `Applied AI suggested fixes to ${stagedCheckSummary.fixableFiles.length} ${stagedCheckSummary.fixableFiles.length === 1 ? 'file' : 'files'}. You can undo anytime before sending.`
                    );
                  }}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/35 rounded-md hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  Apply{' '}
                  {stagedCheckSummary.fixableFiles.length === 1
                    ? 'Fix'
                    : `All Fixes (${stagedCheckSummary.fixableFiles.length})`}
                </button>
              )}

              {undoableCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onUndoAllFixes();
                    setLocalStatus('Reverted applied fixes back to original uploaded code.');
                  }}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-amber-300 bg-[#0B111B] border border-slate-700 rounded-md hover:border-amber-400/60 transition-colors whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Undo Fixes
                </button>
              )}
            </div>
          </div>

          {stagedCheckSummary.filesWithErrors.length > 0 && (
            <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">Files with errors:</span>
              {stagedCheckSummary.filesWithErrors.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCheckerFileId(item.id)}
                  className="font-mono text-red-300 hover:text-red-200 underline underline-offset-2"
                >
                  {item.repoPath} ({item.errorCount})
                </button>
              ))}
            </div>
          )}

          {batchScanError && (
            <div className="p-2.5 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{batchScanError}</span>
            </div>
          )}
        </section>
      )}

      {/* Uploaded Build Files List */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-3.5 sm:px-5 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Uploaded Build Files</h2>
            <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              {droppedFiles.length} {droppedFiles.length === 1 ? 'file' : 'files'} ·{' '}
              {formatBytes(totalBytes)}
              {emptyCreatedFolders.length > 0
                ? ` · ${emptyCreatedFolders.length} empty ${emptyCreatedFolders.length === 1 ? 'folder' : 'folders'}`
                : ''}
            </div>
          </div>

          {(droppedFiles.length > 0 || stagedFolders.length > 0) && (
            <button
              type="button"
              onClick={() => {
                onClearDroppedFiles();
                setActiveFolder('');
                setExpandedFileId(null);
                setCheckerFileId(null);
                setLocalStatus('Cleared all uploaded build files and folders.');
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 rounded-md hover:bg-red-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete All
            </button>
          )}
        </div>

        {droppedFiles.length === 0 ? (
          <div className="p-4 sm:p-5 text-xs text-slate-400 leading-relaxed">
            {stagedFolders.length > 0 ? (
              <>
                Your folders are ready above. Tap a folder like{' '}
                <span className="font-mono text-amber-300">{stagedFolders[0]}/</span> and pick or drop files inside — or send now to save the folder structure on GitHub.
              </>
            ) : (
              <>
                No files uploaded yet. Tap a quick folder above (like{' '}
                <span className="font-mono text-amber-300">libs</span> or{' '}
                <span className="font-mono text-amber-300">SC</span>) or pick files / a{' '}
                <span className="font-mono text-slate-300">.zip</span> to auto-scan and add to your repo build.
              </>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            <PagedFiles files={droppedFiles} focusId={checkerFileId ?? expandedFileId}>{(file) => {
              const isText = file.encoding === 'utf8';
              const isExpanded = expandedFileId === file.id;
              const isCheckerOpen = checkerFileId === file.id;
              const fileStatus = stagedCheckSummary.byFileId[file.id];
              const cached = aiReportsByFileId[file.id];
              const currentSig = isText ? getCodeContentSignature(file.repoPath, file.content) : '';
              const activeAiReport = cached && cached.signature === currentSig ? cached.report : null;

              return (
                <div key={file.id} className="p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                      {isText ? (
                        <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />
                      ) : (
                        <FileIcon className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <input
                        type="text"
                        aria-label={`Repository path for ${file.fileName}`}
                        value={file.repoPath}
                        onChange={(e) => onUpdateDroppedFile(file.id, { repoPath: e.target.value })}
                        onBlur={(e) => {
                          const cleaned = sanitizeDroppedRepoPath(e.target.value);
                          if (cleaned && cleaned !== file.repoPath) {
                            onUpdateDroppedFile(file.id, { repoPath: cleaned });
                          }
                        }}
                        className="flex-1 min-w-0 min-h-[42px] bg-[#0B111B] border border-slate-800 rounded-md px-3 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                      <span className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {isText ? 'Text' : 'Binary'} · {formatBytes(file.sizeBytes)}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isText && (
                          <>
                            <button
                              type="button"
                              onClick={() => setCheckerFileId(isCheckerOpen ? null : file.id)}
                              className={`min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                                isCheckerOpen
                                  ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                                  : fileStatus && fileStatus.errorCount > 0
                                  ? 'bg-red-500/10 border-red-500/35 text-red-300 hover:bg-red-500/20'
                                  : 'bg-[#0B111B] border-slate-800 text-slate-200 hover:border-sky-500/50'
                              }`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                              Scan &amp; Fix
                              {fileStatus && fileStatus.errorCount > 0 && (
                                <span className="font-mono text-red-400 tabular-nums">
                                  ({fileStatus.errorCount})
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => setExpandedFileId(isExpanded ? null : file.id)}
                              className="min-h-[40px] inline-flex items-center gap-1 px-2.5 sm:px-3 text-xs font-medium text-slate-200 bg-[#0B111B] border border-slate-800 rounded-md hover:border-slate-700 transition-colors whitespace-nowrap"
                            >
                              <FileText className="w-3.5 h-3.5 text-sky-400" />
                              {isExpanded ? 'Hide' : 'Edit'}
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            onDeleteDroppedFile(file.id);
                            if (expandedFileId === file.id) setExpandedFileId(null);
                            if (checkerFileId === file.id) setCheckerFileId(null);
                          }}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 rounded-md hover:bg-red-500/20 transition-colors whitespace-nowrap"
                          aria-label={`Delete ${file.repoPath}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>

                  {isText && isCheckerOpen && (
                    <CodeCheckerPanel
                      filePath={file.repoPath}
                      content={file.content}
                      externalAiReport={activeAiReport}
                      onAiReportChange={(report) => onStoreAiReport(file.id, currentSig, report)}
                      canUndo={preFixByFileId[file.id] !== undefined}
                      onApplyFix={(fixedCode) => {
                        onApplyFixToFile(file.id, fixedCode);
                        setLocalStatus(
                          `Applied suggested fix to ${file.repoPath}. You can undo anytime before sending.`
                        );
                      }}
                      onUndoFix={() => {
                        onUndoFixOnFile(file.id);
                        setLocalStatus(`Reverted fix on ${file.repoPath}.`);
                      }}
                    />
                  )}

                  {isText && isExpanded && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-mono truncate">{file.repoPath}</span>
                        <button
                          type="button"
                          onClick={() => handlePasteIntoFile(file)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-md hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          Paste Clipboard
                        </button>
                      </div>
                      <textarea
                        spellCheck={false}
                        rows={12}
                        value={file.content}
                        onChange={(e) => onUpdateDroppedFile(file.id, { content: e.target.value })}
                        placeholder="Paste or type file content..."
                        className="w-full bg-[#090E17] border border-slate-800 rounded-md p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  )}
                </div>
              );
            }}</PagedFiles>
          </div>
        )}
      </section>

      {/* Send to Workflow Panel with Non-Blocking Pre-Send Error Warning */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Send Folders &amp; Files to Repo Build</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Sends all staged files in one commit, including files hidden by the filter. You can also trigger a workflow.
              {emptyCreatedFolders.length > 0 && (
                <span className="text-slate-300">
                  {' '}
                  Empty folders are preserved via <span className="font-mono">.gitkeep</span>.
                </span>
              )}
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            {hasValidRepo ? `${repoOwner}/${repoName} · ${repoBranch || 'main'}` : 'No repo linked yet'}
          </span>
        </div>

        {/* Pre-Workflow Error Warning (Warn + 1-Tap Apply Fix, Still Allow Send) */}
        {hasStagedErrors && (
          <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/35 text-xs space-y-2.5">
            <div className="flex items-start gap-2 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold">
                  {stagedCheckSummary.totalErrors}{' '}
                  {stagedCheckSummary.totalErrors === 1 ? 'error detected' : 'errors detected'} before sending to workflow
                </div>
                <p className="text-amber-200/85 leading-relaxed">
                  Affected:{' '}
                  <span className="font-mono">
                    {stagedCheckSummary.filesWithErrors.map((f) => f.repoPath).join(', ')}
                  </span>
                  . You can apply a 1-tap fix now or still send to your workflow below.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pl-6">
              {hasFixableFiles ? (
                <button
                  type="button"
                  onClick={() => {
                    onApplyAllAiFixes();
                    setLocalStatus(
                      `Applied AI suggested fixes to ${stagedCheckSummary.fixableFiles.length} ${stagedCheckSummary.fixableFiles.length === 1 ? 'file' : 'files'}.`
                    );
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-950 bg-emerald-400 rounded-md hover:bg-emerald-300 transition-colors whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  Apply Suggested Fix
                  {stagedCheckSummary.fixableFiles.length > 1
                    ? ` (${stagedCheckSummary.fixableFiles.length})`
                    : ''}
                </button>
              ) : (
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
                  {isBatchScanning ? 'Scanning...' : 'Scan & Suggest Fix'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setCheckerFileId(stagedCheckSummary.filesWithErrors[0]?.id ?? null)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-amber-200 bg-[#0B111B] border border-amber-500/35 rounded-md hover:border-amber-400 transition-colors whitespace-nowrap"
              >
                Inspect First Error
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder="Commit message (e.g. Add libs folder and build files)"
            className="lg:col-span-7 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />

          <div className="lg:col-span-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isDeploying || !canSendBuild}
              onClick={() =>
                onPushFiles(
                  commitMessage,
                  triggerWorkflow && Boolean(activeWorkflowChoice),
                  activeWorkflowChoice || undefined
                )
              }
              className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Rocket className="w-4 h-4" />
              {isDeploying
                ? 'Sending to Repo Build...'
                : hasStagedErrors
                ? `Send Anyway (${droppedFiles.length})`
                : droppedFiles.length > 0
                ? `Send ${droppedFiles.length} ${droppedFiles.length === 1 ? 'File' : 'Files'} to Build`
                : `Send ${emptyCreatedFolders.length} ${emptyCreatedFolders.length === 1 ? 'Folder' : 'Folders'} to Repo`}
            </button>

            {actionsUrl && (
              <a
                href={actionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
              >
                Open GitHub
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          {availableWorkflowChoices.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={triggerWorkflow}
                  onChange={(e) => setTriggerWorkflow(e.target.checked)}
                  className="w-4 h-4 accent-sky-400"
                />
                <span>Run workflow after upload:</span>
              </label>
              <select
                aria-label="Workflow to run after upload"
                value={activeWorkflowChoice}
                onChange={(e) => onSelectWorkflowId(e.target.value)}
                className="min-h-[36px] bg-[#0B111B] border border-slate-800 rounded-md px-2.5 font-mono text-xs text-slate-200 focus:outline-none focus:border-sky-500"
              >
                {availableWorkflowChoices.map((wf) => (
                  <option key={wf.id} value={wf.id}>
                    {wf.label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="text-slate-500">
              Any workflow in <span className="font-mono">.github/workflows/</span> will appear here automatically.
            </span>
          )}

          {(!hasValidRepo || !hasAnyAuth) && (
            <button
              type="button"
              onClick={onGoToWorkflow}
              className="text-amber-300 hover:text-amber-200 font-medium underline underline-offset-2"
            >
              {!hasAnyAuth
                ? 'Paste Classic Token on Workflow tab'
                : 'Choose or create repo on Workflow tab'}
            </button>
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
          <div className="pt-2 border-t border-slate-800 space-y-2 text-xs">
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
      </section>
    </div>
  );
}
