import JSZip from 'jszip';
import type { DroppedProjectFile } from '../types/builder';

export const QUICK_FOLDER_PRESETS = [
  'libs',
  'SC',
  'src',
  'UI',
  'Config',
  '.github/workflows',
] as const;

const MAX_EXTRACTED_FILES = 60;
const MAX_TEXT_FILE_BYTES = 500_000;
const MAX_BINARY_BYTES = 10_000_000;
const MAX_TOTAL_BYTES = 25_000_000;

const TEXT_EXTENSIONS = new Set<string>([
  'cs',
  'csproj',
  'sln',
  'ini',
  'cfg',
  'conf',
  'xml',
  'json',
  'yml',
  'yaml',
  'txt',
  'md',
  'markdown',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'html',
  'htm',
  'css',
  'scss',
  'svg',
  'py',
  'lua',
  'sh',
  'ps1',
  'bat',
  'cmd',
  'sql',
  'toml',
  'env',
  'gitignore',
  'gitattributes',
  'editorconfig',
  'csv',
  'log',
  'fxmanifest',
  'meta',
  'dat',
  'cpp',
  'c',
  'h',
  'hpp',
  'java',
  'kt',
  'go',
  'rs',
  'rb',
  'php',
]);

const TEXT_BASENAMES = new Set<string>([
  'readme',
  'license',
  'dockerfile',
  'makefile',
  '.gitignore',
  '.gitattributes',
  '.env',
  '.env.example',
  '.editorconfig',
  '.prettierrc',
  '.eslintrc',
]);

export interface UniversalDropZipResult {
  files: DroppedProjectFile[];
  skippedCount: number;
}

function isIgnoredZipPath(normalized: string): boolean {
  const lower = normalized.toLowerCase();
  if (!lower || lower.endsWith('/')) return true;
  if (lower.startsWith('__macosx/') || lower.includes('/__macosx/')) return true;
  if (lower.startsWith('.git/') || lower.includes('/.git/')) return true;
  if (lower.startsWith('.vs/') || lower.includes('/.vs/')) return true;
  if (/(^|\/)(bin|obj|node_modules)\//.test(lower)) return true;
  if (lower.endsWith('/.ds_store') || lower === '.ds_store' || lower.endsWith('/thumbs.db')) return true;
  return false;
}

function normalizeZipPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  if (!cleaned || cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned) || /[\x00-\x1f\x7f]/.test(cleaned)) {
    return null;
  }
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0 || segments.length > 20) return null;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg === '..' || seg === '.') return null;
    if (i === 0 && seg.toLowerCase() === '.git') return null;
    if (/[<>:"|?*]/.test(seg)) return null;
  }
  return segments.join('/');
}

export function sanitizeDroppedRepoPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '').trim();
  const segments = cleaned
    .split('/')
    .map((seg) => seg.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '').trim())
    .filter((seg, idx) => seg && seg !== '.' && seg !== '..' && !(idx === 0 && seg.toLowerCase() === '.git'));

  return segments.slice(0, 20).join('/');
}

function stripCommonRootFolder(paths: string[]): string {
  if (paths.length === 0) return '';
  const firstSeg = paths[0].split('/')[0];
  if (!firstSeg || !paths[0].includes('/')) return '';
  const prefix = `${firstSeg}/`;
  const allShare = paths.every((p) => p.startsWith(prefix));
  return allShare ? prefix : '';
}

export function isLikelyTextFile(fileName: string, mimeType = ''): boolean {
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith('text/') ||
    lowerMime === 'application/json' ||
    lowerMime === 'application/xml' ||
    lowerMime === 'application/javascript' ||
    lowerMime === 'application/x-yaml' ||
    lowerMime === 'image/svg+xml'
  ) {
    return true;
  }

  const base = (fileName.split('/').pop() ?? fileName).toLowerCase();
  if (TEXT_BASENAMES.has(base)) return true;

  const dotIdx = base.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < base.length - 1) {
    const ext = base.slice(dotIdx + 1);
    return TEXT_EXTENSIONS.has(ext);
  }

  return false;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function bytesContainNullBinary(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export async function readDroppedFile(file: File, folderPrefix = ''): Promise<DroppedProjectFile> {
  const relativeName =
    (file as File & { webkitRelativePath?: string }).webkitRelativePath?.trim() || file.name;
  const prefixed = folderPrefix.trim()
    ? `${folderPrefix.replace(/\/+$/, '')}/${relativeName.replace(/^\/+/, '')}`
    : relativeName;
  const safeRepoPath =
    sanitizeDroppedRepoPath(prefixed) || sanitizeDroppedRepoPath(file.name) || 'dropped-file.txt';
  const baseName = safeRepoPath.split('/').pop() || file.name;

  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const treatAsText = isLikelyTextFile(baseName, file.type) && !bytesContainNullBinary(bytes);

  if (treatAsText) {
    if (bytes.byteLength > MAX_TEXT_FILE_BYTES) {
      throw new Error(`Text file "${baseName}" exceeds the 500KB limit.`);
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return {
      id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      repoPath: safeRepoPath,
      fileName: baseName,
      content: text,
      encoding: 'utf8',
      sizeBytes: bytes.byteLength,
      mimeType: file.type || 'text/plain',
    };
  }

  if (bytes.byteLength > MAX_BINARY_BYTES) {
    throw new Error(`Binary file "${baseName}" exceeds the 10MB per-file limit.`);
  }

  return {
    id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    repoPath: safeRepoPath,
    fileName: baseName,
    content: uint8ToBase64(bytes),
    encoding: 'base64',
    sizeBytes: bytes.byteLength,
    mimeType: file.type || 'application/octet-stream',
  };
}

export async function importAnyZipToDropZone(file: File): Promise<UniversalDropZipResult> {
  if (file.size > 30_000_000) {
    throw new Error('ZIP file exceeds the 30MB maximum upload limit.');
  }

  const zip = await JSZip.loadAsync(file);
  const validEntries: Array<{ normalizedPath: string; entry: JSZip.JSZipObject }> = [];
  let skippedCount = 0;

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const normalized = normalizeZipPath(relativePath);
    if (!normalized || isIgnoredZipPath(normalized)) {
      skippedCount += 1;
      return;
    }
    validEntries.push({ normalizedPath: normalized, entry });
  });

  if (validEntries.length === 0) {
    throw new Error('No usable files were found inside this ZIP archive.');
  }
  if (validEntries.length > MAX_EXTRACTED_FILES) {
    throw new Error(
      `ZIP contains ${validEntries.length} files (maximum ${MAX_EXTRACTED_FILES} files per upload).`
    );
  }

  const commonPrefix = stripCommonRootFolder(validEntries.map((e) => e.normalizedPath));
  let runningBytes = 0;
  const files: DroppedProjectFile[] = [];

  for (const item of validEntries) {
    const stripped = commonPrefix
      ? item.normalizedPath.slice(commonPrefix.length)
      : item.normalizedPath;
    const safePath = sanitizeDroppedRepoPath(stripped);
    if (!safePath) {
      skippedCount += 1;
      continue;
    }

    const baseName = safePath.split('/').pop() || safePath;
    const uint8 = await item.entry.async('uint8array');
    const treatAsText = isLikelyTextFile(baseName) && !bytesContainNullBinary(uint8);

    if (treatAsText) {
      if (uint8.byteLength > MAX_TEXT_FILE_BYTES) {
        throw new Error(`Text file "${safePath}" exceeds the 500KB limit.`);
      }
      runningBytes += uint8.byteLength;
      if (runningBytes > MAX_TOTAL_BYTES) {
        throw new Error('Total extracted archive size exceeds the 25MB safety limit.');
      }
      const text = new TextDecoder('utf-8', { fatal: false }).decode(uint8);
      files.push({
        id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        repoPath: safePath,
        fileName: baseName,
        content: text,
        encoding: 'utf8',
        sizeBytes: uint8.byteLength,
        mimeType: 'text/plain',
      });
    } else {
      if (uint8.byteLength > MAX_BINARY_BYTES) {
        throw new Error(`Binary file "${safePath}" exceeds the 10MB per-file limit.`);
      }
      runningBytes += uint8.byteLength;
      if (runningBytes > MAX_TOTAL_BYTES) {
        throw new Error('Total extracted archive size exceeds the 25MB safety limit.');
      }
      const base64Content = await item.entry.async('base64');
      files.push({
        id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        repoPath: safePath,
        fileName: baseName,
        content: base64Content,
        encoding: 'base64',
        sizeBytes: uint8.byteLength,
        mimeType: 'application/octet-stream',
      });
    }
  }

  return { files, skippedCount };
}

export async function exportDroppedFilesAsZip(
  droppedFiles: DroppedProjectFile[],
  archiveBaseName = 'GitPilot-Bundle'
): Promise<string> {
  const zip = new JSZip();
  for (const file of droppedFiles) {
    const cleanPath = sanitizeDroppedRepoPath(file.repoPath);
    if (!cleanPath) continue;
    if (file.encoding === 'base64') {
      zip.file(cleanPath, file.content, { base64: true });
    } else {
      zip.file(cleanPath, file.content);
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const safeBase = archiveBaseName.replace(/[^a-zA-Z0-9._-]/g, '') || 'GitPilot-Bundle';
  const filename = `${safeBase}-Files.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return filename;
}
