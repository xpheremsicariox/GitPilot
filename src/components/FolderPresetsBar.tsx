import React, { useState } from 'react';
import { Folder, Plus, Settings2, X, RotateCcw } from 'lucide-react';
import {
  DEFAULT_FOLDER_PRESETS,
  FOLDER_PRESET_PACKS,
  normalizeFolderPresetList,
} from '../lib/folderPresets';
import { sanitizeDroppedRepoPath } from '../lib/zipTools';

interface FolderPresetsBarProps {
  presets: string[];
  onChangePresets: (next: string[]) => void;
  onSelectPreset: (preset: string) => void;
  existingFolders?: string[];
  activeFolder?: string;
  disabled?: boolean;
  label?: string;
}

export function FolderPresetsBar({
  presets,
  onChangePresets,
  onSelectPreset,
  existingFolders = [],
  activeFolder = '',
  disabled = false,
  label = 'Quick add folder:',
}: FolderPresetsBarProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [newChipInput, setNewChipInput] = useState('');
  const [chipError, setChipError] = useState<string | null>(null);

  const handleAddChip = (e: React.FormEvent) => {
    e.preventDefault();
    setChipError(null);
    const clean = sanitizeDroppedRepoPath(newChipInput);
    if (!clean) {
      setChipError('Enter a valid folder name like public, assets, or tests.');
      return;
    }
    if (presets.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      setChipError(`"${clean}" is already in your quick chips.`);
      return;
    }
    onChangePresets(normalizeFolderPresetList([...presets, clean]));
    setNewChipInput('');
  };

  const handleRemoveChip = (chip: string) => {
    const remaining = presets.filter((p) => p.toLowerCase() !== chip.toLowerCase());
    if (remaining.length === 0) {
      setChipError('Keep at least one quick folder chip (or tap Reset Defaults).');
      return;
    }
    setChipError(null);
    onChangePresets(remaining);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">{label}</span>
        <button
          type="button"
          onClick={() => {
            setIsEditing((v) => !v);
            setChipError(null);
          }}
          aria-label="Customize quick folder chips"
          title="Customize quick folder chips"
          className={`min-h-[32px] inline-flex items-center gap-1 px-2 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
            isEditing
              ? 'text-sky-300 bg-sky-500/15 border-sky-500/45'
              : 'text-slate-400 bg-[#0B111B] border-slate-800 hover:text-slate-100 hover:border-slate-700'
          }`}
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>{isEditing ? 'Done' : 'Customize'}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {presets.map((preset) => {
          const exists = existingFolders.some((f) => f.toLowerCase() === preset.toLowerCase());
          const isSelected = activeFolder.toLowerCase() === preset.toLowerCase();

          return (
            <div key={preset} className="inline-flex items-center">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelectPreset(preset)}
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 text-xs font-mono border transition-colors whitespace-nowrap disabled:opacity-45 ${
                  isEditing ? 'rounded-l-md border-r-0' : 'rounded-md'
                } ${
                  isSelected
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 font-semibold'
                    : exists
                    ? 'bg-[#0B111B] border-amber-500/35 text-amber-200 hover:border-amber-400'
                    : 'bg-[#0B111B] border-slate-800 text-slate-300 hover:border-sky-500/50 hover:text-slate-100'
                }`}
              >
                {exists ? (
                  <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Plus className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                )}
                {preset}
              </button>

              {isEditing && (
                <button
                  type="button"
                  onClick={() => handleRemoveChip(preset)}
                  aria-label={`Remove ${preset} chip`}
                  title={`Remove ${preset}`}
                  className="min-h-[36px] px-2 rounded-r-md bg-[#0B111B] border border-slate-800 text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {isEditing && (
        <div className="rounded-md bg-[#0B111B] border border-slate-800 p-3 space-y-2.5 text-xs">
          <form onSubmit={handleAddChip} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newChipInput}
              onChange={(e) => {
                setNewChipInput(e.target.value);
                setChipError(null);
              }}
              placeholder="Add chip (e.g. public, assets, tests, app)"
              className="flex-1 min-h-[38px] bg-[#111827] border border-slate-800 rounded-md px-2.5 font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={!newChipInput.trim()}
              className="min-h-[38px] inline-flex items-center justify-center gap-1 px-3 font-semibold text-slate-950 bg-sky-400 rounded-md hover:bg-sky-300 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Chip
            </button>
          </form>

          {chipError && <p className="text-[11px] text-red-400">{chipError}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400 mr-0.5">Starter packs:</span>
              {FOLDER_PRESET_PACKS.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => {
                    onChangePresets([...pack.folders]);
                    setChipError(null);
                  }}
                  className="min-h-[30px] px-2 text-[11px] font-medium text-slate-300 bg-[#111827] border border-slate-800 rounded hover:border-sky-500/60 hover:text-sky-300 transition-colors whitespace-nowrap"
                >
                  {pack.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                onChangePresets([...DEFAULT_FOLDER_PRESETS]);
                setChipError(null);
              }}
              className="min-h-[30px] inline-flex items-center gap-1 px-2 text-[11px] text-slate-400 hover:text-slate-100 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
