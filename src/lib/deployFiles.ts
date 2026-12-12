import { uint8ToBase64 } from './base64.ts';
import type { GitHubDeployStep } from '../types/builder';
import { MAX_BINARY_BYTES, MAX_FILES, MAX_TEXT_BYTES, MAX_TOTAL_BYTES, formatBytes } from './fileLimits.ts';

/**
 * Validates that a committed/queried repository path is a safe relative path:
 * - No leading/trailing slashes, backslashes, double slashes, drive letters, or control chars
 * - No "." or ".." traversal segments
 * - Blocks ".git" metadata directory (".github/..." and ".gitignore" remain allowed)
 */
export function isSafeRepoPath(filePath: string): boolean {
  if (!filePath || filePath.length > 240) return false;
  if (
    filePath.startsWith('/') ||
    filePath.endsWith('/') ||
    filePath.includes('\\') ||
    filePath.includes('//') ||
    /^[a-zA-Z]:/.test(filePath) ||
    /[\x00-\x1f\x7f]/.test(filePath)
  ) {
    return false;
  }

  const segments = filePath.split('/');
  if (segments.length === 0 || segments.length > 20) return false;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg || seg === '.' || seg === '..') return false;
    if (i === 0 && seg.toLowerCase() === '.git') return false;
    if (/[<>:"|?*]/.test(seg)) return false;
  }

  return true;
}

type GitHubRequest = (path: string, init?: RequestInit) => Promise<Response>;
type Addition = { path: string; contents: string };
type Result = { steps: GitHubDeployStep[] } & (
  | { ok: true; branch: string; commitSha: string; repoUrl: string; actionsUrl: string }
  | { ok: false; status: number; error: string }
);

function prepareAdditions(files: unknown): Addition[] {
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) {
    throw new Error(`Provide between 1 and ${MAX_FILES} files per commit.`);
  }
  const paths = new Set<string>();
  const encoder = new TextEncoder();
  let total = 0;
  return files.map((file) => {
    if (typeof file?.path !== 'string' || typeof file.content !== 'string') {
      throw new Error('Malformed file entry in payload.');
    }
    const path: string = file.path.trim();
    const rawContent: string = file.content;
    if (!isSafeRepoPath(path)) throw new Error(`Invalid repository path "${path}".`);
    if (paths.has(path)) throw new Error(`Duplicate repository path "${path}".`);
    paths.add(path);

    const binary = file.encoding === 'base64';
    const limit = binary ? MAX_BINARY_BYTES : MAX_TEXT_BYTES;
    let contents: string | Uint8Array;
    let bytes: number;
    if (binary) {
      contents = rawContent.replace(/\s+/g, '');
      if (contents.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(contents)) {
        throw new Error(`Binary file "${path}" contains invalid Base64.`);
      }
      const padding = contents.endsWith('==') ? 2 : contents.endsWith('=') ? 1 : 0;
      bytes = (contents.length / 4) * 3 - padding;
    } else {
      contents = encoder.encode(rawContent);
      bytes = contents.byteLength;
    }
    if (bytes > limit) throw new Error(`File "${path}" exceeds the ${formatBytes(limit)} per-file limit.`);
    total += bytes;
    if (total > MAX_TOTAL_BYTES) {
      throw new Error(`Combined upload exceeds the ${formatBytes(MAX_TOTAL_BYTES)} limit.`);
    }
    return { path, contents: typeof contents === 'string' ? contents : uint8ToBase64(contents) };
  });
}

const CREATE_COMMIT = `
  mutation CommitFiles($input: CreateCommitOnBranchInput!) {
    createCommitOnBranch(input: $input) {
      commit { oid }
    }
  }
`;

async function apiError(response: Response): Promise<string> {
  const data = await response.json().catch(() => null);
  return data?.message || data?.errors?.[0]?.message || `GitHub returned HTTP ${response.status}.`;
}

// The same operation runs in GitHub Pages and Express. Only the authenticated transport differs.
export async function deployFiles(
  target: { owner: string; repo: string; branch: string },
  payload: { files: unknown; commitMessage: unknown; workflowId?: string | null },
  request: GitHubRequest
): Promise<Result> {
  const steps: GitHubDeployStep[] = [];
  let stage = { id: 'validate', label: 'Validate files' };
  const fail = (error: string, status = 400): Result => {
    steps.push({ ...stage, status: 'error', detail: error });
    return { ok: false, status, error, steps };
  };

  let additions: Addition[];
  try {
    additions = prepareAdditions(payload.files);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Invalid upload.');
  }

  const name = `${target.owner}/${target.repo}`;
  const repo = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
  const message = typeof payload.commitMessage === 'string' && payload.commitMessage.trim()
    ? payload.commitMessage.trim() : 'Push files from GitPilot';
  let branch = target.branch;
  let repoUrl: string;
  let commitSha: string | undefined;
  try {
    stage = { id: 'verify', label: 'Verify repository and branch' };
    const metadata = await request(repo);
    if (!metadata.ok) return fail(await apiError(metadata), metadata.status);
    const info = await metadata.json();
    repoUrl = info.html_url;
    branch ||= info.default_branch || 'main';
    const ref = branch.split('/').map(encodeURIComponent).join('/');
    const head = await request(`${repo}/git/ref/heads/${ref}`);
    if (!head.ok && head.status !== 409) return fail(await apiError(head), head.status);
    steps.push({ ...stage, status: 'done', detail: `Connected to ${name} (${branch})` });

    stage = { id: 'commit', label: 'Commit files' };
    if (head.status === 409) {
      const detail = await apiError(head);
      if (!/empty/i.test(detail)) return fail(detail, 409);
      // GitHub's Git refs API requires an initial commit. Never split a multi-file batch.
      if (additions.length !== 1) {
        return fail('Initialize the empty repository with a README before sending a batch.', 409);
      }
      const [file] = additions;
      const path = file.path.split('/').map(encodeURIComponent).join('/');
      const initial = await request(`${repo}/contents/${path}`, {
        method: 'PUT', body: JSON.stringify({ message, branch, content: file.contents }),
      });
      if (!initial.ok) return fail(await apiError(initial), initial.status);
      commitSha = (await initial.json()).commit?.sha;
    } else {
      const expectedHeadOid = (await head.json()).object?.sha;
      if (!expectedHeadOid) return fail('GitHub did not return the current branch commit.', 502);
      const [headline, ...body] = message.split(/\r?\n/);
      const input = {
        branch: { repositoryNameWithOwner: name, refName: `refs/heads/${branch}` },
        expectedHeadOid,
        message: { headline, body: body.join('\n') || undefined },
        fileChanges: { additions },
      };
      // GitHub checks the head and publishes the complete tree atomically. Never retry a
      // write on an ambiguous network failure or silently rebase on a concurrent change.
      const response = await request('/graphql', {
        method: 'POST',
        body: JSON.stringify({ query: CREATE_COMMIT, variables: { input } }),
      });
      if (response.status === 413) return fail('GitHub rejected the upload size. Send a smaller batch.', 413);
      if (!response.ok) return fail(await apiError(response), response.status);
      const result = await response.json();
      if (result.errors?.length) {
        const detail = result.errors[0].message || 'GitHub rejected the commit.';
        const hint = additions.some((file) => file.path.startsWith('.github/workflows/'))
          ? ' Check that your token can write workflows.' : '';
        return fail(detail + hint);
      }
      commitSha = result.data?.createCommitOnBranch?.commit?.oid;
    }
    if (!commitSha) return fail('GitHub did not confirm the commit. Check the branch before retrying.', 502);
  } catch {
    return fail(stage.id === 'commit'
      ? 'Could not confirm the commit. Check the branch before retrying.'
      : 'Unable to reach GitHub to verify the repository.', 502);
  }

  steps.push({
    ...stage, status: 'done',
    detail: `Committed ${additions.length} ${additions.length === 1 ? 'file' : 'files'} in ${commitSha.slice(0, 7)}.`,
  });
  if (payload.workflowId) {
    stage = { id: 'dispatch', label: 'Trigger workflow' };
    try {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const dispatch = await request(`${repo}/actions/workflows/${encodeURIComponent(payload.workflowId)}/dispatches`, {
        method: 'POST', body: JSON.stringify({ ref: branch }),
      });
      steps.push(dispatch.ok
        ? { ...stage, status: 'done', detail: `Dispatched workflow on branch "${branch}"` }
        : { ...stage, status: 'warning', detail: `Files committed. ${await apiError(dispatch)}` });
    } catch {
      steps.push({ ...stage, status: 'warning', detail: 'Files committed. Could not confirm workflow dispatch.' });
    }
  }
  return { ok: true, commitSha, branch, repoUrl, actionsUrl: payload.workflowId ? `${repoUrl}/actions` : repoUrl, steps };
}
