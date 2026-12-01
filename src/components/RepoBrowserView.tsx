import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Folder,
  FolderPlus,
  FileCode2,
  RefreshCw,
  Plus,
  Trash2,
  Save,
  ChevronRight,
  ArrowLeft,
  ExternalLink,
  Search,
  CheckCircle2,
  XCircle,
  ClipboardPaste,
  ShieldCheck,
  Rocket,
  UploadCloud,
  AlertTriangle,
  X,
} from 'lucide-react';
import type { DroppedProjectFile, RepoOpenFile, RepoTreeEntry } from '../types/builder';
import { runLocalCodeCheck } from '../lib/codeChecker';
import {
  importAnyZipToDropZone,
  readDroppedFile,
  sanitizeDroppedRepoPath,
} from '../lib/zipTools';
import { CodeCheckerPanel } from './CodeCheckerPanel';
import { FolderPresetsBar } from './FolderPresetsBar';
import {
  ghDeleteFile,
  ghDeployAndBuild,
  ghLoadTree,
  ghOpenFile,
  ghSaveFile,
} from '../lib/githubApi';

interface RepoBrowserViewProps {
  repoOwner: string;
  repoName: string;
  repoBranch: string;
  hasAnyAuth: boolean;
  oneTimeToken: string;
  folderPresets: string[];
  onChangeFolderPresets: (next: string[]) => void;
  onGoToPush: () => void;
  onCommitSuccess?: (commitSha?: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function RepoBrowserView({
  repoOwner,
  repoName,
  repoBranch,
  hasAnyAuth,
  oneTimeToken,
  folderPresets,
  onChangeFolderPresets,
  onGoToPush,
  onCommitSuccess,
}: RepoBrowserViewProps) {
  const [currentDir, setCurrentDir] = useState('');
  const [entries, setEntries] = useState<RepoTreeEntry[]>([]);
  const [isLoadingTree, setIsLoadingTree] = useState(false);
  const [filterText, setFilterText] = useState('');

  const [openFile, setOpenFile] = useState<RepoOpenFile | null>(null);
  const [editedContent, setEditedContent] = useState('');
  const [preFixContent, setPreFixContent] = useState<string | null>(null);
  const [showChecker, setShowChecker] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeletingPath, setIsDeletingPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('');

  const [showNewFileForm, setShowNewFileForm] = useState(false);
  const [newFileName, setNewFileName] = useState('');

  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  // Direct file upload into the currently open live GitHub folder
  const [pendingUploads, setPendingUploads] = useState<DroppedProjectFile[]>([]);
  const [uploadCommitMsg, setUploadCommitMsg] = useState('');
  const [isReadingUpload, setIsReadingUpload] = useState(false);
  const [isUploadingToFolder, setIsUploadingToFolder] = useState(false);
  const [isDragOverRepo, setIsDragOverRepo] = useState(false);
  const repoFileInputRef = useRef<HTMLInputElement | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasValidRepo = repoOwner.trim().length > 0 && repoName.trim().length > 0;
  const effectiveBranch = repoBranch.trim() || 'main';

  const loadDirectory = useCallback(
    async (dirPath: string) => {
      if (!hasValidRepo || !hasAnyAuth) return;
      setIsLoadingTree(true);
      setErrorMessage(null);
      setConfirmDeletePath(null);

      try {
        const result = await ghLoadTree(
          oneTimeToken,
          {
            owner: repoOwner.trim(),
            repo: repoName.trim(),
            branch: effectiveBranch,
          },
          dirPath
        );
        if (!result.ok) {
          setErrorMessage(result.error || 'Could not load repository folder.');
          setEntries([]);
          return;
        }
        setCurrentDir(dirPath);
        setEntries(result.entries);
      } catch {
        setErrorMessage('Network error while loading repository files.');
      } finally {
        setIsLoadingTree(false);
      }
    },
    [effectiveBranch, hasAnyAuth, hasValidRepo, oneTimeToken, repoName, repoOwner]
  );

  // Reload root whenever linked repository or branch changes
  useEffect(() => {
    setOpenFile(null);
    setEditedContent('');
    setPreFixContent(null);
    setShowChecker(false);
    setCurrentDir('');
    setEntries([]);
    setPendingUploads([]);
    setStatusMessage(null);
    setErrorMessage(null);
    if (hasValidRepo && hasAnyAuth) {
      loadDirectory('');
    }
  }, [repoOwner, repoName, effectiveBranch, hasValidRepo, hasAnyAuth, loadDirectory]);

  const handleOpenFile = async (entry: RepoTreeEntry) => {
    setIsLoadingFile(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setConfirmDeletePath(null);

    try {
      const result = await ghOpenFile(
        oneTimeToken,
        {
          owner: repoOwner.trim(),
          repo: repoName.trim(),
          branch: effectiveBranch,
        },
        entry.path
      );
      if (!result.ok || !result.file) {
        setErrorMessage(result.error || `Unable to open ${entry.path}.`);
        return;
      }
      setOpenFile(result.file);
      setEditedContent(result.file.content);
      setPreFixContent(null);
      setCommitMessage(`Update ${result.file.path}`);
      setShowChecker(false);
    } catch {
      setErrorMessage(`Network error while opening ${entry.path}.`);
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleCreateNewFile = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const combined = currentDir ? `${currentDir}/${newFileName.trim()}` : newFileName.trim();
    const safePath = sanitizeDroppedRepoPath(combined);
    if (!safePath) {
      setErrorMessage('Enter a valid file name (for example: README.md or src/helper.ts).');
      return;
    }

    setOpenFile({
      name: safePath.split('/').pop() || safePath,
      path: safePath,
      sha: '',
      size: 0,
      isBinary: false,
      content: '',
      htmlUrl: '',
    });
    setEditedContent('');
    setPreFixContent(null);
    setCommitMessage(`Create ${safePath}`);
    setShowNewFileForm(false);
    setNewFileName('');
    setShowChecker(false);
    setStatusMessage(`Drafting new file ${safePath}. Edit below and tap Commit Changes.`);
  };

  const createLiveFolder = async (rawFolder: string, isPreset = false) => {
    setErrorMessage(null);
    setStatusMessage(null);
    const trimmed = rawFolder.trim();
    const combined =
      !isPreset && currentDir && !trimmed.includes('/') ? `${currentDir}/${trimmed}` : currentDir && isPreset ? `${currentDir}/${trimmed}` : trimmed;
    const safeFolder = sanitizeDroppedRepoPath(combined);
    if (!safeFolder) {
      setErrorMessage('Enter a valid folder name (for example: libs, SC, src, or UI).');
      return;
    }

    setIsCreatingFolder(true);
    try {
      const gitkeepPath = `${safeFolder}/.gitkeep`;
      const result = await ghSaveFile(
        oneTimeToken,
        {
          owner: repoOwner.trim(),
          repo: repoName.trim(),
          branch: effectiveBranch,
        },
        {
          filePath: gitkeepPath,
          content: '',
          commitMessage: `Create folder ${safeFolder}`,
        }
      );
      if (!result.ok) {
        setErrorMessage(result.error || `Could not create folder ${safeFolder}.`);
        return;
      }

      setShowNewFolderForm(false);
      setNewFolderName('');
      setOpenFile(null);
      setStatusMessage(
        `Created folder "${safeFolder}/" on GitHub. Tap Upload Files below to drop code directly inside.`
      );
      await loadDirectory(safeFolder);
    } catch {
      setErrorMessage('Network error while creating folder on GitHub.');
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createLiveFolder(newFolderName, false);
  };

  const handleStageRepoUploads = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsReadingUpload(true);

    try {
      const filesArray = Array.from(list);
      const collected: DroppedProjectFile[] = [];

      for (const file of filesArray) {
        if (file.name.toLowerCase().endsWith('.zip')) {
          const result = await importAnyZipToDropZone(file);
          for (const extracted of result.files) {
            const finalPath = currentDir
              ? sanitizeDroppedRepoPath(`${currentDir}/${extracted.repoPath}`)
              : extracted.repoPath;
            collected.push({ ...extracted, repoPath: finalPath || extracted.repoPath });
          }
        } else {
          const parsed = await readDroppedFile(file, currentDir);
          collected.push(parsed);
        }
      }

      if (collected.length === 0) {
        setErrorMessage('No valid files selected.');
        return;
      }

      setPendingUploads((prev) => {
        const merged = [...prev];
        for (const item of collected) {
          const idx = merged.findIndex(
            (existing) => existing.repoPath.toLowerCase() === item.repoPath.toLowerCase()
          );
          if (idx >= 0) merged[idx] = item;
          else merged.push(item);
        }
        return merged;
      });
      setUploadCommitMsg(
        currentDir
          ? `Upload ${collected.length} ${collected.length === 1 ? 'file' : 'files'} to ${currentDir}`
          : `Upload ${collected.length} ${collected.length === 1 ? 'file' : 'files'} via GitPilot`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to read selected files.');
    } finally {
      setIsReadingUpload(false);
    }
  };

  const pendingUploadErrors = useMemo(() => {
    let errors = 0;
    for (const file of pendingUploads) {
      if (file.encoding === 'utf8') {
        const rep = runLocalCodeCheck(file.repoPath, file.content);
        errors += rep.issues.filter((i) => i.severity === 'error').length;
      }
    }
    return errors;
  }, [pendingUploads]);

  const handleCommitPendingUploads = async () => {
    if (pendingUploads.length === 0) return;
    setIsUploadingToFolder(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const result = await ghDeployAndBuild(
        oneTimeToken,
        {
          owner: repoOwner.trim(),
          repo: repoName.trim(),
          branch: effectiveBranch,
        },
        {
          triggerWorkflow: false,
          commitMessage:
            uploadCommitMsg.trim() ||
            `Add ${pendingUploads.length} ${pendingUploads.length === 1 ? 'file' : 'files'} to ${currentDir || 'repo'}`,
          files: pendingUploads.map((f) => ({
            path: f.repoPath.trim(),
            content: f.content,
            encoding: f.encoding,
          })),
        }
      );
      if (!result.ok) {
        setErrorMessage(result.error || 'Failed to upload files to GitHub folder.');
        return;
      }

      const uploadedCount = pendingUploads.length;
      setPendingUploads([]);
      setStatusMessage(
        `Committed ${uploadedCount} ${uploadedCount === 1 ? 'file' : 'files'} into ${currentDir ? `${currentDir}/` : 'repo root'}${result.commitSha ? ` (${result.commitSha.slice(0, 7)})` : ''}.`
      );
      onCommitSuccess?.(result.commitSha);
      await loadDirectory(currentDir);
    } catch {
      setErrorMessage('Network error while uploading files to GitHub.');
    } finally {
      setIsUploadingToFolder(false);
    }
  };

  const handleSaveOpenFile = async () => {
    if (!openFile) return;
    setIsSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const result = await ghSaveFile(
        oneTimeToken,
        {
          owner: repoOwner.trim(),
          repo: repoName.trim(),
          branch: effectiveBranch,
        },
        {
          filePath: openFile.path,
          content: editedContent,
          sha: openFile.sha || undefined,
          commitMessage: commitMessage.trim() || `Update ${openFile.path}`,
        }
      );

      if (!result.ok) {
        setErrorMessage(result.error || `Failed to save ${openFile.path}.`);
        return;
      }

      setOpenFile((prev) =>
        prev
          ? {
              ...prev,
              sha: result.sha || prev.sha,
              htmlUrl: result.htmlUrl || prev.htmlUrl,
              content: editedContent,
              size: new TextEncoder().encode(editedContent).length,
            }
          : null
      );
      setPreFixContent(null);
      setStatusMessage(
        `Committed ${openFile.path}${result.commitSha ? ` (${result.commitSha.slice(0, 7)})` : ''}.`
      );
      onCommitSuccess?.(result.commitSha);
      await loadDirectory(currentDir);
    } catch {
      setErrorMessage('Network error while committing changes to GitHub.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteLiveFile = async (filePath: string, sha: string) => {
    setIsDeletingPath(filePath);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const result = await ghDeleteFile(
        oneTimeToken,
        {
          owner: repoOwner.trim(),
          repo: repoName.trim(),
          branch: effectiveBranch,
        },
        {
          filePath,
          sha,
          commitMessage: `Delete ${filePath}`,
        }
      );
      if (!result.ok) {
        setErrorMessage(result.error || `Failed to delete ${filePath}.`);
        return;
      }

      if (openFile?.path === filePath) {
        setOpenFile(null);
        setEditedContent('');
        setPreFixContent(null);
      }
      setConfirmDeletePath(null);
      setStatusMessage(
        `Deleted ${filePath} from GitHub${result.commitSha ? ` (${result.commitSha.slice(0, 7)})` : ''}.`
      );
      await loadDirectory(currentDir);
    } catch {
      setErrorMessage('Network error while deleting file from GitHub.');
    } finally {
      setIsDeletingPath(null);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        setStatusMessage('Clipboard is empty.');
        return;
      }
      setEditedContent(text);
      setStatusMessage('Pasted clipboard text into editor.');
    } catch {
      setStatusMessage('Tap inside the editor box and use your device Paste menu.');
    }
  };

  const filteredEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, filterText]);

  const localCheckSummary = useMemo(() => {
    if (!openFile || openFile.isBinary) return null;
    const report = runLocalCodeCheck(openFile.path, editedContent);
    return {
      errors: report.issues.filter((i) => i.severity === 'error').length,
      warnings: report.issues.filter((i) => i.severity === 'warning').length,
    };
  }, [openFile, editedContent]);

  const breadcrumbs = currentDir ? currentDir.split('/') : [];
  const hasUnsavedChanges = openFile
    ? !openFile.isBinary && (editedContent !== openFile.content || !openFile.sha)
    : false;

  if (!hasValidRepo || !hasAnyAuth) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-100">Repo Browser</h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Create folders, upload files, edit, code-check, and delete live files directly inside any GitHub repository.
          </p>
        </div>

        <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4 max-w-xl">
          <div className="text-sm font-semibold text-slate-100">
            Connect a repository first
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {!hasAnyAuth
              ? 'Paste your Classic GitHub token on the Workflow tab, then choose or create a repository to browse its live files here.'
              : 'Pick or enter a GitHub repository on the Workflow tab to browse and edit its live files.'}
          </p>
          <button
            type="button"
            onClick={onGoToPush}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 transition-colors"
          >
            <Rocket className="w-4 h-4" />
            Go to Workflow Tab
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold text-slate-100">Repo Browser</h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5 font-mono truncate">
            {repoOwner}/{repoName} · <span className="text-sky-300">{effectiveBranch}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowNewFolderForm((v) => !v);
              setShowNewFileForm(false);
            }}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              showNewFolderForm
                ? 'text-sky-300 bg-sky-500/15 border-sky-500/50'
                : 'text-slate-100 bg-[#111827] border-slate-800 hover:border-amber-400/60'
            }`}
          >
            <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
            New Folder
          </button>

          <button
            type="button"
            disabled={isReadingUpload}
            onClick={() => repoFileInputRef.current?.click()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            {isReadingUpload ? 'Reading...' : 'Upload Files'}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowNewFileForm((v) => !v);
              setShowNewFolderForm(false);
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs font-medium text-slate-100 bg-[#111827] border border-slate-800 rounded-md hover:border-sky-500/60 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-sky-400" />
            New File
          </button>

          <button
            type="button"
            disabled={isLoadingTree}
            onClick={() => loadDirectory(currentDir)}
            aria-label="Refresh folder"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-slate-300 bg-[#111827] border border-slate-800 rounded-md hover:border-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingTree ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      <input
        ref={repoFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleStageRepoUploads(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Inline New Folder Creator with 1-Tap Quick Presets */}
      {showNewFolderForm && (
        <form
          onSubmit={handleCreateFolderSubmit}
          className="bg-[#111827] border border-slate-700 rounded-lg p-3.5 sm:p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-100 flex items-center gap-1.5">
              <FolderPlus className="w-4 h-4 text-amber-400" />
              Create Folder {currentDir ? `in ${currentDir}/` : 'at repo root'}
            </span>
            <button
              type="button"
              onClick={() => setShowNewFolderForm(false)}
              className="text-slate-400 hover:text-slate-100"
              aria-label="Cancel new folder"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <FolderPresetsBar
            presets={folderPresets}
            onChangePresets={onChangeFolderPresets}
            disabled={isCreatingFolder}
            label="1-tap quick folder names:"
            onSelectPreset={(preset) => createLiveFolder(preset, true)}
          />

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Or type custom folder name (e.g. libs, SC, Plugins)"
              className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={isCreatingFolder || !newFolderName.trim()}
              className="min-h-[44px] px-4 font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              {isCreatingFolder ? 'Creating...' : 'Create Folder'}
            </button>
          </div>
        </form>
      )}

      {/* Inline New File Creator */}
      {showNewFileForm && (
        <form
          onSubmit={handleCreateNewFile}
          className="bg-[#111827] border border-slate-700 rounded-lg p-3.5 sm:p-4 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-100">
              Create New File {currentDir ? `in ${currentDir}/` : 'at repo root'}
            </span>
            <button
              type="button"
              onClick={() => setShowNewFileForm(false)}
              className="text-slate-400 hover:text-slate-100"
              aria-label="Cancel new file"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              placeholder="e.g. README.md or src/utils.ts"
              className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              className="min-h-[44px] px-4 font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 transition-colors whitespace-nowrap"
            >
              Open Editor
            </button>
          </div>
        </form>
      )}

      {/* Pending Direct Upload Queue for Current Live Folder */}
      {pendingUploads.length > 0 && (
        <section className="bg-[#111827] border border-sky-500/45 rounded-lg p-3.5 sm:p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-100 flex items-center gap-2">
              <UploadCloud className="w-4 h-4 text-sky-400" />
              Ready to upload {pendingUploads.length}{' '}
              {pendingUploads.length === 1 ? 'file' : 'files'} into{' '}
              <span className="font-mono text-amber-300">{currentDir ? `${currentDir}/` : 'Root'}</span>
            </div>
            <button
              type="button"
              onClick={() => setPendingUploads([])}
              className="text-slate-400 hover:text-red-300 font-medium"
            >
              Clear Queue
            </button>
          </div>

          {pendingUploadErrors > 0 && (
            <div className="p-2.5 rounded-md bg-amber-500/10 border border-amber-500/35 text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Auto-scan noticed {pendingUploadErrors}{' '}
                {pendingUploadErrors === 1 ? 'local error' : 'local errors'} in these files. You can still commit below or review them in the Build tab.
              </span>
            </div>
          )}

          <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-md bg-[#0B111B]">
            {pendingUploads.map((item) => (
              <div
                key={item.id}
                className="px-3 py-2 flex items-center justify-between gap-2"
              >
                <span className="font-mono text-sky-300 truncate">{item.repoPath}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {formatBytes(item.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingUploads((prev) => prev.filter((p) => p.id !== item.id))
                    }
                    aria-label={`Remove ${item.repoPath} from upload queue`}
                    className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded text-slate-400 hover:text-red-400"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={uploadCommitMsg}
              onChange={(e) => setUploadCommitMsg(e.target.value)}
              placeholder="Commit message..."
              className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="button"
              disabled={isUploadingToFolder}
              onClick={handleCommitPendingUploads}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              {isUploadingToFolder ? 'Uploading...' : 'Commit to Repo'}
            </button>
          </div>
        </section>
      )}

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

      {/* Open File Editor + Code Checker View */}
      {openFile ? (
        <section className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setOpenFile(null);
                  setPreFixContent(null);
                  setConfirmDeletePath(null);
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-sky-300 truncate">
                  {openFile.path}
                </div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {openFile.sha ? formatBytes(openFile.size) : 'New file (uncommitted)'}
                  {hasUnsavedChanges ? ' · Unsaved edits' : ''}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!openFile.isBinary && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowChecker((v) => !v)}
                    className={`min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      showChecker
                        ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                        : 'bg-[#0B111B] border-slate-800 text-slate-200 hover:border-sky-500/50'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                    Check &amp; Recommend
                    {localCheckSummary && localCheckSummary.errors > 0 && (
                      <span className="font-mono text-red-400 tabular-nums">
                        ({localCheckSummary.errors})
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handlePasteClipboard}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md hover:text-sky-300 transition-colors whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    Paste
                  </button>
                </>
              )}

              {openFile.htmlUrl && (
                <a
                  href={openFile.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
                >
                  GitHub
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>

          <div className="p-4 space-y-4">
            {openFile.isBinary ? (
              <div className="p-5 rounded-md bg-[#0B111B] border border-slate-800 text-xs text-slate-400 space-y-2">
                <div className="font-medium text-slate-200">
                  Binary or large file ({formatBytes(openFile.size)})
                </div>
                <p>
                  This file cannot be edited as plain text in the mobile editor. You can view it on GitHub or delete it below.
                </p>
              </div>
            ) : (
              <>
                {showChecker && (
                  <CodeCheckerPanel
                    filePath={openFile.path}
                    content={editedContent}
                    canUndo={preFixContent !== null}
                    onApplyFix={(fixedCode) => {
                      setPreFixContent(editedContent);
                      setEditedContent(fixedCode);
                      setStatusMessage(
                        `Applied suggested fix to ${openFile.path}. Review and tap Commit Changes (or Undo Fix).`
                      );
                    }}
                    onUndoFix={() => {
                      if (preFixContent !== null) {
                        setEditedContent(preFixContent);
                        setPreFixContent(null);
                        setStatusMessage(`Reverted fix on ${openFile.path}.`);
                      }
                    }}
                  />
                )}

                <textarea
                  spellCheck={false}
                  rows={18}
                  value={editedContent}
                  onChange={(e) => setEditedContent(e.target.value)}
                  placeholder="Type or paste file content..."
                  className="w-full bg-[#090E17] border border-slate-800 rounded-md p-3.5 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </>
            )}

            {/* Commit & Delete Footer */}
            <div className="pt-3 border-t border-slate-800 flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
              {!openFile.isBinary && (
                <>
                  <input
                    type="text"
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    placeholder={`Update ${openFile.path}`}
                    className="flex-1 min-h-[44px] bg-[#0B111B] border border-slate-800 rounded-md px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    disabled={isSaving || !hasUnsavedChanges}
                    onClick={handleSaveOpenFile}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Save className="w-4 h-4" />
                    {isSaving ? 'Committing...' : 'Commit Changes'}
                  </button>
                </>
              )}

              {openFile.sha && (
                <div className="flex items-center gap-2 shrink-0 lg:ml-auto">
                  {confirmDeletePath === openFile.path ? (
                    <>
                      <button
                        type="button"
                        disabled={isDeletingPath === openFile.path}
                        onClick={() => handleDeleteLiveFile(openFile.path, openFile.sha)}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-500 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {isDeletingPath === openFile.path ? 'Deleting...' : 'Confirm Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePath(null)}
                        className="min-h-[44px] px-3 text-xs font-medium text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md hover:text-slate-100 whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePath(openFile.path)}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 rounded-md hover:bg-red-500/20 transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete from GitHub
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      ) : (
        /* Directory Browser View (Supports Drag-and-Drop Directly Into Open Folder) */
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOverRepo(true);
          }}
          onDragLeave={() => setIsDragOverRepo(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOverRepo(false);
            handleStageRepoUploads(e.dataTransfer.files);
          }}
          className={`bg-[#111827] border rounded-lg overflow-hidden transition-colors ${
            isDragOverRepo ? 'border-sky-400 bg-sky-500/5' : 'border-slate-800'
          }`}
        >
          {/* Breadcrumbs + Search Bar */}
          <div className="px-3.5 sm:px-4 py-3 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <nav aria-label="Folder breadcrumbs" className="flex flex-wrap items-center gap-1 text-xs font-mono">
              <button
                type="button"
                onClick={() => loadDirectory('')}
                className={`min-h-[36px] px-2 rounded hover:bg-slate-800 transition-colors ${
                  currentDir === '' ? 'text-sky-300 font-semibold' : 'text-slate-300'
                }`}
              >
                {repoName}
              </button>
              {breadcrumbs.map((crumb, idx) => {
                const crumbPath = breadcrumbs.slice(0, idx + 1).join('/');
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumbPath}>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <button
                      type="button"
                      onClick={() => loadDirectory(crumbPath)}
                      className={`min-h-[36px] px-2 rounded hover:bg-slate-800 transition-colors ${
                        isLast ? 'text-sky-300 font-semibold' : 'text-slate-300'
                      }`}
                    >
                      {crumb}
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>

            <div className="relative sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-3.5 pointer-events-none" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter files..."
                className="w-full min-h-[40px] bg-[#0B111B] border border-slate-800 rounded-md pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* File & Folder Rows */}
          {isLoadingTree || isLoadingFile ? (
            <div className="p-6 text-xs text-slate-400 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-sky-400" />
              <span>{isLoadingFile ? 'Opening file...' : 'Loading repository contents...'}</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="p-6 text-xs text-slate-400">
              {entries.length === 0
                ? 'This folder is empty. Tap New Folder, Upload Files, or New File above — or drag and drop files right here.'
                : 'No files match that filter.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {currentDir && (
                <button
                  type="button"
                  onClick={() => {
                    const parent = currentDir.includes('/')
                      ? currentDir.slice(0, currentDir.lastIndexOf('/'))
                      : '';
                    loadDirectory(parent);
                  }}
                  className="w-full min-h-[46px] px-4 py-2.5 flex items-center gap-3 text-left text-xs font-mono text-slate-300 hover:bg-slate-800/40 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>..</span>
                </button>
              )}

              {filteredEntries.map((entry) => {
                const isConfirming = confirmDeletePath === entry.path;
                const isDeleting = isDeletingPath === entry.path;

                return (
                  <div
                    key={entry.path}
                    className="min-h-[48px] px-4 py-2 flex items-center justify-between gap-2 hover:bg-slate-800/30 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        entry.type === 'dir' ? loadDirectory(entry.path) : handleOpenFile(entry)
                      }
                      className="flex-1 min-w-0 min-h-[40px] flex items-center gap-3 text-left"
                    >
                      {entry.type === 'dir' ? (
                        <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                      ) : (
                        <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />
                      )}
                      <span className="font-mono text-xs text-slate-100 truncate">
                        {entry.name}
                      </span>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {entry.type === 'file' && (
                        <>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums hidden sm:inline">
                            {formatBytes(entry.size)}
                          </span>

                          {isConfirming ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => handleDeleteLiveFile(entry.path, entry.sha)}
                                className="min-h-[38px] px-2.5 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-500 disabled:opacity-50 whitespace-nowrap"
                              >
                                {isDeleting ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePath(null)}
                                className="min-h-[38px] px-2 text-xs text-slate-300 bg-[#0B111B] border border-slate-800 rounded-md whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePath(entry.path)}
                              aria-label={`Delete ${entry.path} from GitHub`}
                              title={`Delete ${entry.path}`}
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
