import React, { useState } from 'react';
import { Plus, Trash2, FolderGit2, X } from 'lucide-react';
import type { SavedWorkspace } from '../types/builder';
import { PWAInstallButton } from './PWAInstallButton';

interface WorkspacesModalProps {
  workspaces: SavedWorkspace[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (label: string, repoOwner: string, repoName: string, repoBranch: string) => void;
  onDeleteWorkspace: (id: string) => void;
  onClose: () => void;
}

export function WorkspacesModal({
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
  onDeleteWorkspace,
  onClose,
}: WorkspacesModalProps) {
  const [label, setLabel] = useState('');
  const [repoOwner, setRepoOwner] = useState('');
  const [repoName, setRepoName] = useState('');
  const [repoBranch, setRepoBranch] = useState('main');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedLabel = label.trim() || repoName.trim() || 'New Workspace';
    onCreateWorkspace(cleanedLabel, repoOwner.trim(), repoName.trim(), repoBranch.trim() || 'main');
    setLabel('');
    setRepoOwner('');
    setRepoName('');
    setRepoBranch('main');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Manage Saved Workspaces"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[88vh] bg-[#0D1422] border border-slate-800 rounded-t-2xl sm:rounded-lg flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Saved Workspaces</h2>
            <p className="text-xs text-slate-400">
              Keep quick shortcuts to your GitHub repositories and branches on this device.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workspaces switcher"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
          {/* Saved Workspaces List */}
          <div className="md:col-span-7 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-slate-300">Saved on This Device</span>
              <span className="font-mono tabular-nums">
                {workspaces.length} {workspaces.length === 1 ? 'workspace' : 'workspaces'}
              </span>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-lg divide-y divide-slate-800/80 overflow-hidden">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const repoLabel =
                  ws.repoOwner && ws.repoName
                    ? `${ws.repoOwner}/${ws.repoName} (${ws.repoBranch || 'main'})`
                    : 'No repo linked yet';

                return (
                  <div
                    key={ws.id}
                    className={`p-3.5 flex items-center justify-between gap-2.5 transition-colors ${
                      isActive ? 'bg-slate-800/50' : 'hover:bg-slate-800/20'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(ws.id);
                        onClose();
                      }}
                      className="flex-1 min-w-0 text-left space-y-0.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {ws.label}
                        </span>
                        {isActive && (
                          <span className="text-[11px] font-medium text-sky-400">· Active</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono truncate">
                        <FolderGit2 className="w-3 h-3 text-slate-500 shrink-0" />
                        <span className="truncate">{repoLabel}</span>
                      </div>
                    </button>

                    {workspaces.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteWorkspace(ws.id)}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-400 bg-[#0B111B] border border-slate-800 rounded-md hover:text-red-400 transition-colors shrink-0"
                        aria-label={`Delete ${ws.label}`}
                        title="Delete workspace"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add Workspace Form */}
          <div className="md:col-span-5 bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-4">
            <h3 className="text-xs font-semibold text-slate-100">Add Workspace</h3>

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="text-slate-400">Workspace Label</span>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Web App or Mobile Bot"
                  className="w-full min-h-[42px] bg-[#0B111B] border border-slate-800 rounded-md px-3 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">GitHub Owner (optional)</span>
                <input
                  type="text"
                  value={repoOwner}
                  onChange={(e) => setRepoOwner(e.target.value)}
                  placeholder="username"
                  className="w-full min-h-[42px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-slate-400">Repo (optional)</span>
                  <input
                    type="text"
                    value={repoName}
                    onChange={(e) => setRepoName(e.target.value)}
                    placeholder="my-repo"
                    className="w-full min-h-[42px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-400">Branch</span>
                  <input
                    type="text"
                    value={repoBranch}
                    onChange={(e) => setRepoBranch(e.target.value)}
                    placeholder="main"
                    className="w-full min-h-[42px] bg-[#0B111B] border border-slate-800 rounded-md px-3 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </label>
              </div>

              <button
                type="submit"
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Save Workspace
              </button>
            </form>

            <div className="pt-3 border-t border-slate-800">
              <PWAInstallButton />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
