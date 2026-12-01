import { QUICK_FOLDER_PRESETS, sanitizeDroppedRepoPath } from './zipTools';

const FOLDER_PRESETS_STORAGE_KEY = 'gitpilot_quick_folder_presets_v1';

export const DEFAULT_FOLDER_PRESETS: string[] = [...QUICK_FOLDER_PRESETS];

export const FOLDER_PRESET_PACKS: Array<{
  id: string;
  label: string;
  folders: string[];
}> = [
  {
    id: 'modding',
    label: 'Modding / C#',
    folders: ['libs', 'SC', 'src', 'UI', 'Config', '.github/workflows'],
  },
  {
    id: 'web',
    label: 'Web / React',
    folders: ['src', 'public', 'assets', 'components', '.github/workflows'],
  },
  {
    id: 'python',
    label: 'Python',
    folders: ['src', 'tests', 'scripts', 'config', '.github/workflows'],
  },
  {
    id: 'android',
    label: 'Android',
    folders: ['app/src/main', 'assets', 'libs', 'res', '.github/workflows'],
  },
];

export function normalizeFolderPresetList(list: string[]): string[] {
  const seen = new Set<string>();
  const cleanList: string[] = [];
  for (const item of list) {
    const clean = sanitizeDroppedRepoPath(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanList.push(clean);
    if (cleanList.length >= 16) break;
  }
  return cleanList;
}

export function loadCustomFolderPresets(): string[] {
  try {
    const raw = localStorage.getItem(FOLDER_PRESETS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = normalizeFolderPresetList(
          parsed.filter((item): item is string => typeof item === 'string')
        );
        if (cleaned.length > 0) {
          return cleaned;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_FOLDER_PRESETS];
}

export function saveCustomFolderPresets(presets: string[]): string[] {
  const normalized = normalizeFolderPresetList(presets);
  const next = normalized.length > 0 ? normalized : [...DEFAULT_FOLDER_PRESETS];
  try {
    localStorage.setItem(FOLDER_PRESETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}
