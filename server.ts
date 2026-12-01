import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const GITHUB_API_BASE = 'https://api.github.com';

const OWNER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
const REPO_REGEX = /^[a-zA-Z0-9._-]{1,100}$/;
const BRANCH_REGEX = /^[a-zA-Z0-9._/-]{1,120}$/;
const SHA_REGEX = /^[a-f0-9]{40}$/i;
const WORKFLOW_FILE_REGEX = /^[a-zA-Z0-9._-]{1,120}\.ya?ml$/i;

interface GitHubRepoTarget {
  owner: string;
  repo: string;
  branch: string;
}

function resolveGitHubToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate.length >= 10 && candidate.length <= 300 && !/\s/.test(candidate)) {
      return candidate;
    }
  }
  const envToken = process.env.GITHUB_TOKEN?.trim();
  if (envToken && envToken.length >= 10) {
    return envToken;
  }
  return null;
}

function parseRepoTarget(body: Record<string, unknown>): { target?: GitHubRepoTarget; error?: string } {
  const rawOwner = typeof body.owner === 'string' ? body.owner.trim() : '';
  const rawRepo = typeof body.repo === 'string' ? body.repo.trim() : '';
  const rawBranch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main';

  if (!OWNER_REGEX.test(rawOwner)) {
    return { error: 'Invalid GitHub owner or organization name.' };
  }
  if (!REPO_REGEX.test(rawRepo) || rawRepo === '.' || rawRepo === '..') {
    return { error: 'Invalid GitHub repository name.' };
  }
  if (
    !BRANCH_REGEX.test(rawBranch) ||
    rawBranch.includes('..') ||
    rawBranch.startsWith('/') ||
    rawBranch.endsWith('/')
  ) {
    return { error: 'Invalid branch name.' };
  }

  return {
    target: {
      owner: rawOwner,
      repo: rawRepo,
      branch: rawBranch,
    },
  };
}

/**
 * Validates that a committed/queried repository path is a safe relative path:
 * - No leading/trailing slashes, backslashes, double slashes, drive letters, or control chars
 * - No "." or ".." traversal segments
 * - Blocks ".git" metadata directory (".github/..." and ".gitignore" remain allowed)
 */
function isSafeRepoPath(filePath: string): boolean {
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

function encodeRepoPath(filePath: string): string {
  return filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function parseWorkflowRef(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^[1-9]\d{0,15}$/.test(trimmed)) {
      return trimmed;
    }
    const base = trimmed.startsWith('.github/workflows/')
      ? trimmed.slice('.github/workflows/'.length)
      : trimmed;
    if (WORKFLOW_FILE_REGEX.test(base) && !base.includes('..') && !base.includes('/')) {
      return base;
    }
  }
  return null;
}

function isValidSha(sha: unknown): sha is string {
  return typeof sha === 'string' && SHA_REGEX.test(sha.trim());
}

function isAllowedArtifactRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'api.github.com' ||
      host === 'github.com' ||
      host.endsWith('.githubusercontent.com') ||
      host.endsWith('.blob.core.windows.net')
    );
  } catch {
    return false;
  }
}

function looksBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const byte = buf[i];
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspicious += 1;
    }
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.12;
}

async function githubFetch(
  apiPath: string,
  token: string,
  init: RequestInit = {}
): Promise<globalThis.Response> {
  if (!apiPath.startsWith('/')) {
    throw new Error('Internal error: invalid GitHub API path.');
  }
  const url = `${GITHUB_API_BASE}${apiPath}`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'GitPilot-Mobile-Assistant',
    Authorization: `Bearer ${token}`,
  };
  if (init.body) {
    headers['Content-Type'] = 'application/json';
  }
  return fetch(url, {
    ...init,
    headers,
  });
}

async function parseErrorMessage(res: globalThis.Response): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string; errors?: Array<{ message?: string }> };
    if (data?.message) {
      const detail = data.errors?.[0]?.message ? ` (${data.errors[0].message})` : '';
      return `${data.message}${detail}`;
    }
  } catch {
    // fallback to HTTP status
  }
  return `GitHub API returned HTTP ${res.status}`;
}

async function checkFileExists(
  target: GitHubRepoTarget,
  token: string,
  filePath: string
): Promise<{ exists: boolean; sha?: string }> {
  const encodedPath = encodeRepoPath(filePath);
  const res = await githubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(target.branch)}`,
    token,
    { method: 'GET' }
  );
  if (res.status === 200) {
    const json = (await res.json()) as { sha?: string };
    return { exists: true, sha: json.sha };
  }
  return { exists: false };
}

async function fetchRepoWorkflows(
  owner: string,
  repo: string,
  token: string
): Promise<
  Array<{
    id: number;
    name: string;
    path: string;
    fileName: string;
    state: string;
    htmlUrl: string;
  }>
> {
  const wfRes = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows?per_page=30`,
    token
  );
  if (!wfRes.ok) {
    return [];
  }
  const wfData = (await wfRes.json()) as {
    workflows?: Array<{
      id: number;
      name: string;
      path: string;
      state: string;
      html_url: string;
    }>;
  };
  return (wfData.workflows ?? [])
    .filter((w) => w.path && w.path.startsWith('.github/workflows/'))
    .map((w) => ({
      id: w.id,
      name: w.name || w.path.split('/').pop() || 'Workflow',
      path: w.path,
      fileName: w.path.split('/').pop() || w.path,
      state: w.state,
      htmlUrl: w.html_url,
    }));
}

async function startServer() {
  const app = express();
  app.use('/api/github/deploy-and-build', express.json({ limit: '28mb' }));
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/github/config', (_req: Request, res: Response) => {
    const hasServerToken = Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim().length >= 10);
    const hasAiChecker = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
    res.json({ hasServerToken, hasAiChecker });
  });

  app.post('/api/github/repos', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a one-time GitHub token to load your repositories.',
      });
      return;
    }

    try {
      const [reposRes, userRes] = await Promise.all([
        githubFetch(
          '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member',
          token
        ),
        githubFetch('/user', token).catch(() => null),
      ]);

      if (!reposRes.ok) {
        const msg = await parseErrorMessage(reposRes);
        res.status(reposRes.status === 401 ? 401 : 400).json({ error: msg, repos: [] });
        return;
      }

      let userLogin = '';
      if (userRes && userRes.ok) {
        try {
          const userData = (await userRes.json()) as { login?: string };
          if (typeof userData.login === 'string') {
            userLogin = userData.login;
          }
        } catch {
          // ignore optional login lookup failure
        }
      }

      const data = (await reposRes.json()) as Array<{
        id: number;
        name: string;
        full_name: string;
        default_branch: string;
        private: boolean;
        updated_at: string;
        owner?: { login?: string };
      }>;

      const repos = data
        .filter((r) => Boolean(r.owner?.login))
        .map((r) => ({
          id: r.id,
          owner: r.owner?.login ?? '',
          name: r.name,
          fullName: r.full_name,
          defaultBranch: r.default_branch || 'main',
          isPrivate: r.private,
          updatedAt: r.updated_at,
        }));

      res.json({ ok: true, userLogin, repos });
    } catch {
      res.status(502).json({ error: 'Unable to fetch repositories from GitHub.', repos: [] });
    }
  });

  app.post('/api/github/create-repo', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a one-time GitHub token (with repo scope) to create a new repository.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const isPrivate = body.isPrivate !== false;
    const rawDesc =
      typeof body.description === 'string' && body.description.trim()
        ? body.description.trim().slice(0, 180)
        : 'Created with GitPilot';

    if (!REPO_REGEX.test(rawName) || rawName === '.' || rawName === '..') {
      res.status(400).json({
        error: 'Repository name can only contain letters, numbers, dots, underscores, and hyphens.',
      });
      return;
    }

    try {
      const createRes = await githubFetch('/user/repos', token, {
        method: 'POST',
        body: JSON.stringify({
          name: rawName,
          description: rawDesc,
          private: isPrivate,
          auto_init: true,
        }),
      });

      if (!createRes.ok) {
        const msg = await parseErrorMessage(createRes);
        res.status(createRes.status === 422 ? 409 : 400).json({ error: msg });
        return;
      }

      const created = (await createRes.json()) as {
        name: string;
        full_name: string;
        default_branch: string;
        private: boolean;
        html_url: string;
        owner?: { login?: string };
      };

      res.json({
        ok: true,
        owner: created.owner?.login ?? '',
        repo: created.name,
        fullName: created.full_name,
        defaultBranch: created.default_branch || 'main',
        isPrivate: created.private,
        htmlUrl: created.html_url,
      });
    } catch {
      res.status(502).json({ error: 'Unable to create repository on GitHub.' });
    }
  });

  app.post('/api/github/workflows', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a one-time GitHub Personal Access Token (or set GITHUB_TOKEN in Secrets).',
      });
      return;
    }

    const parsed = parseRepoTarget(req.body as Record<string, unknown>);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    try {
      const workflows = await fetchRepoWorkflows(parsed.target.owner, parsed.target.repo, token);
      res.json({ ok: true, workflows });
    } catch {
      res.status(502).json({ error: 'Unable to load workflows from GitHub.', workflows: [] });
    }
  });

  app.post('/api/github/verify', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a one-time GitHub Personal Access Token (or set GITHUB_TOKEN in Secrets).',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const target = parsed.target;

    try {
      const repoRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`,
        token
      );
      if (!repoRes.ok) {
        const msg = await parseErrorMessage(repoRes);
        res.status(repoRes.status === 404 ? 404 : 400).json({ error: msg });
        return;
      }

      const repoData = (await repoRes.json()) as {
        full_name: string;
        default_branch: string;
        private: boolean;
        html_url: string;
        permissions?: { push?: boolean };
      };

      const workflows = await fetchRepoWorkflows(target.owner, target.repo, token);

      res.json({
        ok: true,
        fullName: repoData.full_name,
        defaultBranch: repoData.default_branch,
        isPrivate: repoData.private,
        htmlUrl: repoData.html_url,
        canPush: repoData.permissions?.push ?? true,
        workflowsCount: workflows.length,
        workflows,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach GitHub API. Check network connectivity and try again.' });
    }
  });

  app.post('/api/github/deploy-and-build', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a one-time GitHub Personal Access Token (or configure GITHUB_TOKEN in Secrets).',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const target = parsed.target;
    const rawFiles = body.files;
    const triggerWorkflow = body.triggerWorkflow === true;
    const requestedWorkflowRef = parseWorkflowRef(body.workflowId);

    if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > 60) {
      res.status(400).json({ error: 'Provide between 1 and 60 valid files.' });
      return;
    }

    const validatedFiles: Array<{ path: string; content: string; encoding: 'utf8' | 'base64' }> = [];
    const seenPaths = new Set<string>();
    let totalPayloadChars = 0;

    for (const item of rawFiles) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof (item as { path?: unknown }).path !== 'string' ||
        typeof (item as { content?: unknown }).content !== 'string'
      ) {
        res.status(400).json({ error: 'Malformed file entry in payload.' });
        return;
      }
      const filePath = (item as { path: string }).path.trim();
      const rawContent = (item as { content: string }).content;
      const encoding = (item as { encoding?: unknown }).encoding === 'base64' ? 'base64' : 'utf8';

      if (seenPaths.has(filePath)) {
        continue;
      }

      if (!isSafeRepoPath(filePath)) {
        res.status(400).json({
          error: `Path "${filePath}" is not a valid safe repository path.`,
        });
        return;
      }

      if (encoding === 'base64') {
        const cleanedBase64 = rawContent.replace(/\s+/g, '');
        if (!cleanedBase64 || cleanedBase64.length > 14_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
          res.status(400).json({ error: `Binary file "${filePath}" is invalid or exceeds the 10MB per-file limit.` });
          return;
        }
        totalPayloadChars += cleanedBase64.length;
        if (totalPayloadChars > 26_000_000) {
          res.status(400).json({ error: 'Combined upload payload exceeds the 20MB limit.' });
          return;
        }
        seenPaths.add(filePath);
        validatedFiles.push({ path: filePath, content: cleanedBase64, encoding: 'base64' });
        continue;
      }

      if (rawContent.length > 500_000) {
        res.status(400).json({ error: `Text file "${filePath}" exceeds the 500KB limit.` });
        return;
      }
      totalPayloadChars += rawContent.length;
      if (totalPayloadChars > 26_000_000) {
        res.status(400).json({ error: 'Combined upload payload exceeds the 20MB limit.' });
        return;
      }
      seenPaths.add(filePath);
      validatedFiles.push({ path: filePath, content: rawContent, encoding: 'utf8' });
    }

    const commitMessage =
      typeof body.commitMessage === 'string' && body.commitMessage.trim().length > 0
        ? body.commitMessage.trim().slice(0, 140)
        : 'Push files from GitPilot';

    const steps: Array<{ id: string; label: string; status: 'done' | 'warning' | 'error'; detail: string }> = [];

    try {
      const repoRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`,
        token
      );
      if (!repoRes.ok) {
        const msg = await parseErrorMessage(repoRes);
        res.status(repoRes.status === 404 ? 404 : 400).json({
          error: `Repository access failed: ${msg}`,
          steps: [{ id: 'verify', label: 'Verify Repository', status: 'error', detail: msg }],
        });
        return;
      }
      const repoData = (await repoRes.json()) as { html_url: string; default_branch: string };
      const effectiveBranch = target.branch || repoData.default_branch || 'main';
      steps.push({
        id: 'verify',
        label: 'Verify Repository',
        status: 'done',
        detail: `Connected to ${target.owner}/${target.repo} (${effectiveBranch})`,
      });

      let latestCommitSha = '';
      const committedPaths: string[] = [];

      for (const file of validatedFiles) {
        const encodedPath = encodeRepoPath(file.path);
        const existing = await checkFileExists({ ...target, branch: effectiveBranch }, token, file.path);

        const putBody: Record<string, string> = {
          message: `${commitMessage} (${file.path})`,
          content:
            file.encoding === 'base64'
              ? file.content
              : Buffer.from(file.content, 'utf8').toString('base64'),
          branch: effectiveBranch,
        };
        if (existing.sha) {
          putBody.sha = existing.sha;
        }

        const putRes = await githubFetch(
          `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodedPath}`,
          token,
          {
            method: 'PUT',
            body: JSON.stringify(putBody),
          }
        );

        if (!putRes.ok) {
          const msg = await parseErrorMessage(putRes);
          const hint =
            file.path.startsWith('.github/workflows/') && (putRes.status === 403 || putRes.status === 404)
              ? ' — Ensure your GitHub token includes the "workflow" scope (or Workflows: Read & write).'
              : '';
          steps.push({
            id: 'commit',
            label: 'Push Files to GitHub',
            status: 'error',
            detail: `Failed on ${file.path}: ${msg}${hint}`,
          });
          res.status(400).json({ error: `Failed committing ${file.path}: ${msg}${hint}`, steps });
          return;
        }

        const putJson = (await putRes.json()) as { commit?: { sha?: string } };
        if (putJson.commit?.sha) {
          latestCommitSha = putJson.commit.sha;
        }
        committedPaths.push(file.path);
      }

      steps.push({
        id: 'commit',
        label: 'Push Files to GitHub',
        status: 'done',
        detail: `Committed ${committedPaths.length} ${committedPaths.length === 1 ? 'file' : 'files'} (${committedPaths.join(', ')})`,
      });

      let workflowUrl = `${repoData.html_url}/actions`;

      if (triggerWorkflow && requestedWorkflowRef) {
        await new Promise((resolve) => setTimeout(resolve, 1200));

        const dispatchRes = await githubFetch(
          `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/workflows/${encodeURIComponent(requestedWorkflowRef)}/dispatches`,
          token,
          {
            method: 'POST',
            body: JSON.stringify({ ref: effectiveBranch }),
          }
        );

        if (dispatchRes.status === 204 || dispatchRes.ok) {
          steps.push({
            id: 'dispatch',
            label: 'Trigger Workflow',
            status: 'done',
            detail: `Dispatched workflow on branch "${effectiveBranch}"`,
          });
        } else {
          const msg = await parseErrorMessage(dispatchRes);
          steps.push({
            id: 'dispatch',
            label: 'Trigger Workflow',
            status: 'warning',
            detail: `Files pushed. Manual dispatch note: ${msg}`,
          });
        }
      } else {
        workflowUrl = repoData.html_url;
      }

      res.json({
        ok: true,
        commitSha: latestCommitSha,
        branch: effectiveBranch,
        actionsUrl: workflowUrl,
        repoUrl: repoData.html_url,
        steps,
      });
    } catch {
      res.status(502).json({
        error: 'Network error while communicating with GitHub API.',
        steps,
      });
    }
  });

  app.post('/api/github/dispatch', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a one-time GitHub Personal Access Token (or configure GITHUB_TOKEN in Secrets).',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const workflowRef = parseWorkflowRef(body.workflowId);
    if (!workflowRef) {
      res.status(400).json({ error: 'Select a valid workflow file to run.' });
      return;
    }

    const target = parsed.target;

    try {
      const dispatchRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/workflows/${encodeURIComponent(workflowRef)}/dispatches`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ ref: target.branch }),
        }
      );

      if (dispatchRes.status === 204 || dispatchRes.ok) {
        res.json({
          ok: true,
          message: `Dispatched workflow on ${target.owner}/${target.repo} (${target.branch}).`,
          actionsUrl: `https://github.com/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions`,
        });
        return;
      }

      const msg = await parseErrorMessage(dispatchRes);
      const hint =
        dispatchRes.status === 422
          ? ' Ensure this workflow defines "workflow_dispatch:" under its "on:" triggers.'
          : '';
      res.status(dispatchRes.status === 404 ? 404 : 400).json({ error: `${msg}${hint}` });
    } catch {
      res.status(502).json({ error: 'Unable to reach GitHub API to dispatch workflow.' });
    }
  });

  app.post('/api/github/runs', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a GitHub Personal Access Token to fetch workflow runs.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const target = parsed.target;
    const workflowRef = parseWorkflowRef(body.workflowId);

    try {
      const endpoint = workflowRef
        ? `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/workflows/${encodeURIComponent(workflowRef)}/runs?per_page=8`
        : `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs?per_page=10`;

      const runsRes = await githubFetch(endpoint, token);

      if (!runsRes.ok) {
        const msg = await parseErrorMessage(runsRes);
        res.status(runsRes.status === 404 ? 404 : 400).json({ error: msg, runs: [] });
        return;
      }

      const data = (await runsRes.json()) as {
        workflow_runs?: Array<{
          id: number;
          run_number: number;
          name?: string;
          status: string;
          conclusion: string | null;
          head_branch: string;
          head_sha: string;
          event: string;
          created_at: string;
          updated_at: string;
          html_url: string;
        }>;
      };

      const rawRuns = data.workflow_runs ?? [];

      let artifactFetchCount = 0;
      const runs = await Promise.all(
        rawRuns.map(async (r) => {
          let artifacts: Array<{ id: number; name: string; sizeInBytes: number; expired: boolean }> = [];
          if (r.status === 'completed' && r.conclusion === 'success' && artifactFetchCount < 5) {
            artifactFetchCount += 1;
            try {
              const artRes = await githubFetch(
                `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs/${r.id}/artifacts`,
                token
              );
              if (artRes.ok) {
                const artJson = (await artRes.json()) as {
                  artifacts?: Array<{
                    id: number;
                    name: string;
                    size_in_bytes: number;
                    expired: boolean;
                  }>;
                };
                artifacts = (artJson.artifacts ?? []).map((a) => ({
                  id: a.id,
                  name: a.name,
                  sizeInBytes: a.size_in_bytes,
                  expired: a.expired,
                }));
              }
            } catch {
              // skip artifact lookup failure
            }
          }

          return {
            id: r.id,
            runNumber: r.run_number,
            workflowName: r.name || 'Workflow',
            status: r.status,
            conclusion: r.conclusion,
            branch: r.head_branch,
            sha: r.head_sha.slice(0, 7),
            fullSha: r.head_sha,
            event: r.event,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
            htmlUrl: r.html_url,
            artifacts,
          };
        })
      );

      // Also check the repository's latest GitHub Release (gracefully null if none exists)
      let latestRelease: {
        id: number;
        tagName: string;
        name: string;
        publishedAt: string;
        htmlUrl: string;
        assets: Array<{ id: number; name: string; sizeInBytes: number; contentType: string }>;
      } | null = null;

      try {
        const relRes = await githubFetch(
          `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/latest`,
          token
        );
        if (relRes.ok) {
          const relJson = (await relRes.json()) as {
            id: number;
            tag_name?: string;
            name?: string;
            published_at?: string;
            created_at?: string;
            html_url?: string;
            assets?: Array<{
              id: number;
              name: string;
              size: number;
              content_type?: string;
            }>;
          };
          latestRelease = {
            id: relJson.id,
            tagName: relJson.tag_name || '',
            name: relJson.name || relJson.tag_name || 'Latest Release',
            publishedAt: relJson.published_at || relJson.created_at || '',
            htmlUrl: relJson.html_url || '',
            assets: (relJson.assets ?? []).map((a) => ({
              id: a.id,
              name: a.name,
              sizeInBytes: a.size ?? 0,
              contentType: a.content_type || 'application/octet-stream',
            })),
          };
        }
      } catch {
        // ignore optional release lookup failure
      }

      res.json({ ok: true, runs, latestRelease });
    } catch {
      res.status(502).json({ error: 'Unable to fetch GitHub Actions runs.', runs: [], latestRelease: null });
    }
  });

  app.post('/api/github/run-jobs', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({ error: 'Provide a GitHub token to view live job steps.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const runId = Number(body.runId);
    if (!Number.isInteger(runId) || runId <= 0) {
      res.status(400).json({ error: 'Invalid workflow run ID.' });
      return;
    }

    const target = parsed.target;

    try {
      const jobsRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs/${runId}/jobs?per_page=20`,
        token
      );
      if (!jobsRes.ok) {
        const msg = await parseErrorMessage(jobsRes);
        res.status(jobsRes.status === 404 ? 404 : 400).json({ error: msg, jobs: [] });
        return;
      }

      const data = (await jobsRes.json()) as {
        jobs?: Array<{
          id: number;
          name: string;
          status: string;
          conclusion: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          html_url?: string;
          steps?: Array<{
            number: number;
            name: string;
            status: string;
            conclusion: string | null;
            started_at?: string | null;
            completed_at?: string | null;
          }>;
        }>;
      };

      const jobs = (data.jobs ?? []).map((job) => ({
        id: job.id,
        name: job.name || 'Job',
        status: job.status,
        conclusion: job.conclusion,
        startedAt: job.started_at ?? null,
        completedAt: job.completed_at ?? null,
        htmlUrl: job.html_url || '',
        steps: (job.steps ?? []).map((step) => ({
          number: step.number,
          name: step.name,
          status: step.status,
          conclusion: step.conclusion,
          startedAt: step.started_at ?? null,
          completedAt: step.completed_at ?? null,
        })),
      }));

      res.json({ ok: true, jobs });
    } catch {
      res.status(502).json({ error: 'Unable to fetch workflow job steps.', jobs: [] });
    }
  });

  app.post('/api/github/run-rerun', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({ error: 'Provide a GitHub token to re-run workflows.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const runId = Number(body.runId);
    if (!Number.isInteger(runId) || runId <= 0) {
      res.status(400).json({ error: 'Invalid workflow run ID.' });
      return;
    }

    const target = parsed.target;

    try {
      const basePath = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs/${runId}`;
      let rerunRes = await githubFetch(`${basePath}/rerun-failed-jobs`, token, { method: 'POST' });

      if (!rerunRes.ok && (rerunRes.status === 403 || rerunRes.status === 404 || rerunRes.status === 422)) {
        rerunRes = await githubFetch(`${basePath}/rerun`, token, { method: 'POST' });
      }

      if (rerunRes.status === 201 || rerunRes.status === 204 || rerunRes.ok) {
        res.json({ ok: true, message: 'Re-run started on GitHub Actions.' });
        return;
      }

      const msg = await parseErrorMessage(rerunRes);
      res.status(rerunRes.status === 404 ? 404 : 400).json({ error: msg });
    } catch {
      res.status(502).json({ error: 'Unable to restart workflow run on GitHub.' });
    }
  });

  app.post('/api/github/tree', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({ error: 'Provide a GitHub token to browse repository files.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const rawDirPath = typeof body.dirPath === 'string' ? body.dirPath.trim().replace(/^\/+|\/+$/g, '') : '';
    if (rawDirPath && !isSafeRepoPath(rawDirPath)) {
      res.status(400).json({ error: 'Invalid folder path.' });
      return;
    }

    const target = parsed.target;
    const pathSegment = rawDirPath ? `/${encodeRepoPath(rawDirPath)}` : '';

    try {
      const treeRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents${pathSegment}?ref=${encodeURIComponent(target.branch)}`,
        token
      );

      if (treeRes.status === 404) {
        res.json({ ok: true, entries: [] });
        return;
      }

      if (!treeRes.ok) {
        const msg = await parseErrorMessage(treeRes);
        res.status(400).json({ error: msg, entries: [] });
        return;
      }

      const data = await treeRes.json();
      if (!Array.isArray(data)) {
        res.status(400).json({ error: 'The requested path is a file, not a folder.', entries: [] });
        return;
      }

      const entries = (
        data as Array<{
          name: string;
          path: string;
          type: string;
          size?: number;
          sha: string;
          html_url?: string;
        }>
      )
        .filter((item) => item.type === 'file' || item.type === 'dir')
        .map((item) => ({
          name: item.name,
          path: item.path,
          type: (item.type === 'dir' ? 'dir' : 'file') as 'file' | 'dir',
          size: item.size ?? 0,
          sha: item.sha,
          htmlUrl: item.html_url || '',
        }))
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });

      res.json({ ok: true, entries });
    } catch {
      res.status(502).json({ error: 'Unable to load folder contents from GitHub.', entries: [] });
    }
  });

  app.post('/api/github/file', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({ error: 'Provide a GitHub token to open repository files.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : '';
    if (!isSafeRepoPath(filePath)) {
      res.status(400).json({ error: 'Invalid repository file path.' });
      return;
    }

    const target = parsed.target;

    try {
      const fileRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(filePath)}?ref=${encodeURIComponent(target.branch)}`,
        token
      );

      if (!fileRes.ok) {
        const msg = await parseErrorMessage(fileRes);
        res.status(fileRes.status === 404 ? 404 : 400).json({ error: msg });
        return;
      }

      const data = (await fileRes.json()) as {
        type?: string;
        name: string;
        path: string;
        sha: string;
        size: number;
        encoding?: string;
        content?: string;
        html_url?: string;
      };

      if (data.type !== 'file') {
        res.status(400).json({ error: 'Selected path is not a file.' });
        return;
      }

      const tooLargeForEditor = (data.size ?? 0) > 500_000;
      let isBinary = tooLargeForEditor;
      let decodedContent = '';

      if (!tooLargeForEditor && typeof data.content === 'string') {
        const buf = Buffer.from(data.content.replace(/\s+/g, ''), 'base64');
        if (looksBinaryBuffer(buf)) {
          isBinary = true;
        } else {
          decodedContent = buf.toString('utf8');
        }
      }

      res.json({
        ok: true,
        file: {
          name: data.name,
          path: data.path,
          sha: data.sha,
          size: data.size ?? 0,
          isBinary,
          content: decodedContent,
          htmlUrl: data.html_url || '',
        },
      });
    } catch {
      res.status(502).json({ error: 'Unable to fetch file content from GitHub.' });
    }
  });

  app.post('/api/github/file-save', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({ error: 'Provide a GitHub token to save files.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : '';
    if (!isSafeRepoPath(filePath)) {
      res.status(400).json({ error: 'Invalid repository file path.' });
      return;
    }

    if (typeof body.content !== 'string' || body.content.length > 500_000) {
      res.status(400).json({ error: 'File content must be UTF-8 text under 500KB.' });
      return;
    }

    const existingSha = body.sha !== undefined && body.sha !== '' ? body.sha : undefined;
    if (existingSha !== undefined && !isValidSha(existingSha)) {
      res.status(400).json({ error: 'Invalid file SHA.' });
      return;
    }

    const commitMessage =
      typeof body.commitMessage === 'string' && body.commitMessage.trim().length > 0
        ? body.commitMessage.trim().slice(0, 140)
        : `Update ${filePath}`;

    const target = parsed.target;

    try {
      const putBody: Record<string, string> = {
        message: commitMessage,
        content: Buffer.from(body.content, 'utf8').toString('base64'),
        branch: target.branch,
      };
      if (existingSha) {
        putBody.sha = existingSha.trim();
      } else {
        const current = await checkFileExists(target, token, filePath);
        if (current.sha) {
          putBody.sha = current.sha;
        }
      }

      const saveRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(filePath)}`,
        token,
        {
          method: 'PUT',
          body: JSON.stringify(putBody),
        }
      );

      if (!saveRes.ok) {
        const msg = await parseErrorMessage(saveRes);
        const hint =
          filePath.startsWith('.github/workflows/') && (saveRes.status === 403 || saveRes.status === 404)
            ? ' — Ensure your GitHub token includes the "workflow" scope.'
            : '';
        res.status(saveRes.status === 409 ? 409 : 400).json({ error: `${msg}${hint}` });
        return;
      }

      const saved = (await saveRes.json()) as {
        content?: { sha?: string; html_url?: string };
        commit?: { sha?: string };
      };

      res.json({
        ok: true,
        sha: saved.content?.sha ?? '',
        htmlUrl: saved.content?.html_url ?? '',
        commitSha: saved.commit?.sha ?? '',
      });
    } catch {
      res.status(502).json({ error: 'Unable to commit changes to GitHub.' });
    }
  });

  app.post('/api/github/file-delete', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({ error: 'Provide a GitHub token to delete files.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : '';
    if (!isSafeRepoPath(filePath)) {
      res.status(400).json({ error: 'Invalid repository file path.' });
      return;
    }

    if (!isValidSha(body.sha)) {
      res.status(400).json({ error: 'Valid file SHA is required to delete a file.' });
      return;
    }

    const commitMessage =
      typeof body.commitMessage === 'string' && body.commitMessage.trim().length > 0
        ? body.commitMessage.trim().slice(0, 140)
        : `Delete ${filePath}`;

    const target = parsed.target;

    try {
      const delRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(filePath)}`,
        token,
        {
          method: 'DELETE',
          body: JSON.stringify({
            message: commitMessage,
            sha: body.sha.trim(),
            branch: target.branch,
          }),
        }
      );

      if (!delRes.ok) {
        const msg = await parseErrorMessage(delRes);
        res.status(delRes.status === 404 ? 404 : 400).json({ error: msg });
        return;
      }

      const deleted = (await delRes.json()) as { commit?: { sha?: string } };
      res.json({
        ok: true,
        commitSha: deleted.commit?.sha ?? '',
      });
    } catch {
      res.status(502).json({ error: 'Unable to delete file on GitHub.' });
    }
  });

  app.post('/api/github/artifact-download', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a GitHub Personal Access Token to download build artifacts.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const artifactId = Number(body.artifactId);
    if (!Number.isInteger(artifactId) || artifactId <= 0) {
      res.status(400).json({ error: 'Invalid artifact ID.' });
      return;
    }

    const rawName = typeof body.artifactName === 'string' ? body.artifactName : `artifact-${artifactId}`;
    const safeFilename = `${rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'artifact'}.zip`;

    const target = parsed.target;

    try {
      const firstRes = await githubFetch(
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/artifacts/${artifactId}/zip`,
        token,
        { method: 'GET', redirect: 'manual' }
      );

      let zipRes = firstRes;
      if (firstRes.status >= 300 && firstRes.status < 400) {
        const location = firstRes.headers.get('location');
        if (!location || !isAllowedArtifactRedirectUrl(location)) {
          res.status(502).json({ error: 'Artifact download redirect was rejected.' });
          return;
        }
        zipRes = await fetch(location, { method: 'GET' });
      }

      if (!zipRes.ok) {
        const msg = await parseErrorMessage(zipRes);
        res.status(zipRes.status === 404 ? 404 : 400).json({ error: msg });
        return;
      }

      const arrayBuffer = await zipRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.send(buffer);
    } catch {
      res.status(502).json({ error: 'Unable to download artifact from GitHub.' });
    }
  });

  app.post('/api/github/release-download', async (req: Request, res: Response) => {
    const token = resolveGitHubToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Provide a GitHub Personal Access Token to download release assets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const parsed = parseRepoTarget(body);
    if (!parsed.target) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const assetId = Number(body.assetId);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      res.status(400).json({ error: 'Invalid release asset ID.' });
      return;
    }

    const rawName = typeof body.assetName === 'string' ? body.assetName : `release-${assetId}.zip`;
    const safeFilename = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || `release-${assetId}.zip`;

    const target = parsed.target;

    try {
      const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/assets/${assetId}`;
      const firstRes = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/octet-stream',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'GitPilot-Mobile-Assistant',
          Authorization: `Bearer ${token}`,
        },
      });

      let assetRes = firstRes;
      if (firstRes.status >= 300 && firstRes.status < 400) {
        const location = firstRes.headers.get('location');
        if (!location || !isAllowedArtifactRedirectUrl(location)) {
          res.status(502).json({ error: 'Release asset download redirect was rejected.' });
          return;
        }
        assetRes = await fetch(location, { method: 'GET' });
      }

      if (!assetRes.ok) {
        const msg = await parseErrorMessage(assetRes);
        res.status(assetRes.status === 404 ? 404 : 400).json({ error: msg });
        return;
      }

      const arrayBuffer = await assetRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      res.setHeader('Content-Type', assetRes.headers.get('content-type') || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.send(buffer);
    } catch {
      res.status(502).json({ error: 'Unable to download release asset from GitHub.' });
    }
  });

  app.post('/api/code-check', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'AI Deep Scan is not configured yet. Add GEMINI_API_KEY in Settings > Secrets, then retry.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : '';
    const content = typeof body.content === 'string' ? body.content : '';

    if (!filePath || filePath.length > 240) {
      res.status(400).json({ error: 'Provide a valid file name or path to scan.' });
      return;
    }
    if (!content.trim() || content.length > 120_000) {
      res.status(400).json({ error: 'File must contain between 1 and 120,000 characters for AI Deep Scan.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const prompt = [
        'You are a senior code reviewer inside GitPilot, a mobile GitHub assistant.',
        'Analyze the file below for:',
        '1. Syntax errors, runtime bugs, broken imports, security flaws, or workflow/config mistakes (include 1-based line numbers when clear).',
        '2. Better Alternatives: concrete recommendations for modern libraries, APIs, GitHub Actions versions, or cleaner patterns ("Instead of X, use Y" and why).',
        '3. If there are real errors or safe improvements to apply directly, return the complete corrected file in "fixedCode". If the file is already clean and needs no edits, return an empty string for "fixedCode".',
        'Keep summaries and explanations concise and easy to read on a phone screen.',
        '',
        `File path: ${filePath}`,
        '--- FILE CONTENT START ---',
        content,
        '--- FILE CONTENT END ---',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              language: { type: Type.STRING },
              summary: { type: Type.STRING },
              issues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    severity: { type: Type.STRING, enum: ['error', 'warning', 'info'] },
                    line: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                    fixHint: { type: Type.STRING },
                  },
                  required: ['severity', 'title', 'detail'],
                },
              },
              alternatives: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    current: { type: Type.STRING },
                    suggested: { type: Type.STRING },
                    why: { type: Type.STRING },
                  },
                  required: ['current', 'suggested', 'why'],
                },
              },
              fixedCode: { type: Type.STRING },
            },
            required: ['language', 'summary', 'issues', 'alternatives'],
          },
        },
      });

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({ error: 'AI Deep Scan returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        language?: string;
        summary?: string;
        issues?: Array<{
          severity?: string;
          line?: number;
          title?: string;
          detail?: string;
          fixHint?: string;
        }>;
        alternatives?: Array<{
          current?: string;
          suggested?: string;
          why?: string;
        }>;
        fixedCode?: string;
      };

      const issues = Array.isArray(parsed.issues)
        ? parsed.issues.slice(0, 30).map((issue) => ({
            severity: (
              issue.severity === 'error' || issue.severity === 'warning' || issue.severity === 'info'
                ? issue.severity
                : 'info'
            ) as 'error' | 'warning' | 'info',
            line: typeof issue.line === 'number' && issue.line > 0 ? issue.line : undefined,
            title: String(issue.title || 'Code note').slice(0, 140),
            detail: String(issue.detail || '').slice(0, 400),
            fixHint: issue.fixHint ? String(issue.fixHint).slice(0, 300) : undefined,
          }))
        : [];

      const alternatives = Array.isArray(parsed.alternatives)
        ? parsed.alternatives.slice(0, 12).map((alt) => ({
            current: String(alt.current || '').slice(0, 160),
            suggested: String(alt.suggested || '').slice(0, 160),
            why: String(alt.why || '').slice(0, 320),
          }))
        : [];

      const fixedCode =
        typeof parsed.fixedCode === 'string' && parsed.fixedCode.trim().length > 0
          ? parsed.fixedCode
          : undefined;

      res.json({
        ok: true,
        report: {
          source: 'ai',
          language: String(parsed.language || 'Code').slice(0, 60),
          summary: String(parsed.summary || 'AI Deep Scan complete.').slice(0, 360),
          issues,
          alternatives,
          fixedCode,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI Deep Scan failed.';
      res.status(502).json({
        error: `AI Deep Scan failed: ${msg}`,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GitPilot server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
