import type { RepoOpenFile } from '../types/builder';
import { MAX_TEXT_BYTES } from './fileLimits.ts';

function base64ToBytes(rawBase64: string): Uint8Array {
  const cleaned = rawBase64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function looksBinaryBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 7 || (b > 14 && b < 32)) suspicious += 1;
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.12;
}

interface GitHubFile {
  name: string;
  path: string;
  sha: string;
  size: number;
  content?: string;
  html_url?: string;
}

export async function readRepoFile(
  data: GitHubFile,
  fetchBlob: (sha: string) => Promise<Response>
): Promise<RepoOpenFile | null> {
  const file = {
    name: data.name,
    path: data.path,
    sha: data.sha,
    size: data.size,
    htmlUrl: data.html_url || '',
    isBinary: true,
    content: '',
  };
  if (data.size > MAX_TEXT_BYTES) return file;

  // GitHub's Contents API omits inline content above 1 MB. Read the same revision by SHA.
  let content = data.content;
  if (data.size > 0 && !content) {
    const response = await fetchBlob(encodeURIComponent(data.sha));
    if (!response.ok) return null;
    const blob = await response.json() as { content?: string };
    content = blob.content;
  }

  const bytes = base64ToBytes(content ?? '');
  if (bytes.length !== data.size) return null;
  if (looksBinaryBytes(bytes)) return file;
  return { ...file, isBinary: false, content: new TextDecoder().decode(bytes) };
}
