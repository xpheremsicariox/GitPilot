import type {
  CodeCheckReport,
  GitHubArtifact,
  GitHubDeployStep,
  GitHubReleaseAsset,
  GitHubReleaseSummary,
  GitHubRepoSummary,
  GitHubWorkflowInfo,
  GitHubWorkflowJob,
  GitHubWorkflowRun,
  RepoOpenFile,
  RepoTreeEntry,
  RepoVerifyResult,
} from '../types/builder';

const GITHUB_API_BASE = 'https://api.github.com';

export interface GitHubTarget {
  owner: string;
  repo: string;
  branch: string;
}

export type BackendMode = 'server' | 'static';

let detectedMode: BackendMode | null = null;
let cachedConfig: { mode: BackendMode; hasServerToken: boolean; hasAiChecker: boolean } | null = null;
let probePromise: Promise<{ mode: BackendMode; hasServerToken: boolean; hasAiChecker: boolean }> | null =
  null;

function isJsonResponse(res: Response): boolean {
  const ct = res.headers.get('content-type') || '';
  return ct.toLowerCase().includes('application/json');
}

export async function probeBackendConfig(): Promise<{
  mode: BackendMode;
  hasServerToken: boolean;
  hasAiChecker: boolean;
}> {
  if (cachedConfig) return cachedConfig;
  if (probePromise) return probePromise;

  probePromise = (async () => {
    try {
      const res = await fetch('/api/github/config', { method: 'GET' });
      if (res.ok && isJsonResponse(res)) {
        const data = (await res.json()) as {
          hasServerToken?: boolean;
          hasAiChecker?: boolean;
        };
        detectedMode = 'server';
        cachedConfig = {
          mode: 'server',
          hasServerToken: Boolean(data?.hasServerToken),
          hasAiChecker: Boolean(data?.hasAiChecker),
        };
        return cachedConfig;
      }
    } catch {
      // Static host (e.g. GitHub Pages) — no /api backend
    }
    detectedMode = 'static';
    cachedConfig = {
      mode: 'static',
      hasServerToken: false,
      hasAiChecker: false,
    };
    return cachedConfig;
  })();

  return probePromise;
}

async function getMode(): Promise<BackendMode> {
  if (detectedMode) return detectedMode;
  const cfg = await probeBackendConfig();
  return cfg.mode;
}

function buildServerHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const t = token.trim();
  if (t) headers.Authorization = `Bearer ${t}`;
  return headers;
}

function encodeRepoPath(filePath: string): string {
  return filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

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

async function directGitHubFetch(
  apiPath: string,
  token: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    Authorization: `Bearer ${token.trim()}`,
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  return fetch(`${GITHUB_API_BASE}${apiPath}`, {
    ...init,
    headers,
  });
}

async function parseDirectError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string; errors?: Array<{ message?: string }> };
    if (data?.message) {
      const detail = data.errors?.[0]?.message ? ` (${data.errors[0].message})` : '';
      return `${data.message}${detail}`;
    }
  } catch {
    // ignore
  }
  return `GitHub API returned HTTP ${res.status}`;
}

function requireToken(token: string): string | null {
  const trimmed = token.trim();
  if (trimmed.length < 10) return null;
  return trimmed;
}

async function directFetchWorkflows(
  owner: string,
  repo: string,
  token: string
): Promise<GitHubWorkflowInfo[]> {
  const wfRes = await directGitHubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows?per_page=30`,
    token
  );
  if (!wfRes.ok) return [];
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

async function directCheckFileExists(
  target: GitHubTarget,
  token: string,
  filePath: string
): Promise<{ exists: boolean; sha?: string }> {
  const res = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(filePath)}?ref=${encodeURIComponent(target.branch)}`,
    token
  );
  if (res.status === 200) {
    const json = (await res.json()) as { sha?: string };
    return { exists: true, sha: json.sha };
  }
  return { exists: false };
}

export async function ghListRepos(
  token: string
): Promise<{ ok: boolean; userLogin?: string; repos: GitHubRepoSummary[]; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/repos', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({}),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      userLogin?: string;
      repos?: GitHubRepoSummary[];
      error?: string;
    };
    if (!res.ok) return { ok: false, repos: [], error: data.error || 'Could not load repositories.' };
    return { ok: true, userLogin: data.userLogin || '', repos: data.repos ?? [] };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, repos: [], error: 'Paste your Classic GitHub token first.' };

  const [reposRes, userRes] = await Promise.all([
    directGitHubFetch(
      '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member',
      t
    ),
    directGitHubFetch('/user', t).catch(() => null),
  ]);

  if (!reposRes.ok) {
    return { ok: false, repos: [], error: await parseDirectError(reposRes) };
  }

  let userLogin = '';
  if (userRes && userRes.ok) {
    try {
      const u = (await userRes.json()) as { login?: string };
      userLogin = u.login || '';
    } catch {
      // ignore
    }
  }

  const raw = (await reposRes.json()) as Array<{
    id: number;
    name: string;
    full_name: string;
    default_branch: string;
    private: boolean;
    updated_at: string;
    owner?: { login?: string };
  }>;

  const repos: GitHubRepoSummary[] = raw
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

  return { ok: true, userLogin, repos };
}

export async function ghCreateRepo(
  token: string,
  payload: { name: string; isPrivate: boolean; description?: string }
): Promise<{
  ok: boolean;
  owner?: string;
  repo?: string;
  fullName?: string;
  defaultBranch?: string;
  htmlUrl?: string;
  error?: string;
}> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/create-repo', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      owner?: string;
      repo?: string;
      fullName?: string;
      defaultBranch?: string;
      htmlUrl?: string;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: data.error || 'Could not create repository.' };
    return { ok: true, ...data };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const res = await directGitHubFetch('/user/repos', t, {
    method: 'POST',
    body: JSON.stringify({
      name: payload.name.trim(),
      description: payload.description || 'Created with GitPilot',
      private: payload.isPrivate,
      auto_init: true,
    }),
  });
  if (!res.ok) return { ok: false, error: await parseDirectError(res) };

  const created = (await res.json()) as {
    name: string;
    full_name: string;
    default_branch: string;
    html_url: string;
    owner?: { login?: string };
  };

  return {
    ok: true,
    owner: created.owner?.login ?? '',
    repo: created.name,
    fullName: created.full_name,
    defaultBranch: created.default_branch || 'main',
    htmlUrl: created.html_url,
  };
}

export async function ghListWorkflows(
  token: string,
  target: GitHubTarget
): Promise<{ ok: boolean; workflows: GitHubWorkflowInfo[] }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/workflows', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify(target),
    });
    const data = (await res.json()) as { workflows?: GitHubWorkflowInfo[] };
    return { ok: res.ok, workflows: Array.isArray(data.workflows) ? data.workflows : [] };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, workflows: [] };
  const workflows = await directFetchWorkflows(target.owner, target.repo, t);
  return { ok: true, workflows };
}

export async function ghVerifyRepo(
  token: string,
  target: GitHubTarget
): Promise<{
  ok: boolean;
  result?: RepoVerifyResult & { workflows?: GitHubWorkflowInfo[] };
  error?: string;
}> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/verify', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify(target),
    });
    const data = (await res.json()) as RepoVerifyResult & {
      workflows?: GitHubWorkflowInfo[];
      error?: string;
    };
    if (!res.ok) return { ok: false, error: data.error || 'Repository verification failed.' };
    return { ok: true, result: data };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const repoRes = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`,
    t
  );
  if (!repoRes.ok) return { ok: false, error: await parseDirectError(repoRes) };

  const repoData = (await repoRes.json()) as {
    full_name: string;
    default_branch: string;
    private: boolean;
    html_url: string;
    permissions?: { push?: boolean };
  };
  const workflows = await directFetchWorkflows(target.owner, target.repo, t);

  return {
    ok: true,
    result: {
      ok: true,
      fullName: repoData.full_name,
      defaultBranch: repoData.default_branch,
      isPrivate: repoData.private,
      htmlUrl: repoData.html_url,
      canPush: repoData.permissions?.push ?? true,
      workflowsCount: workflows.length,
      workflows,
    },
  };
}

export async function ghListRunsAndRelease(
  token: string,
  target: GitHubTarget,
  workflowId?: string
): Promise<{
  ok: boolean;
  runs: GitHubWorkflowRun[];
  latestRelease: GitHubReleaseSummary | null;
}> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/runs', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, workflowId: workflowId || undefined }),
    });
    const data = (await res.json()) as {
      runs?: GitHubWorkflowRun[];
      latestRelease?: GitHubReleaseSummary | null;
    };
    return {
      ok: res.ok,
      runs: Array.isArray(data.runs) ? data.runs : [],
      latestRelease: data.latestRelease ?? null,
    };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, runs: [], latestRelease: null };

  const endpoint = workflowId
    ? `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/workflows/${encodeURIComponent(workflowId)}/runs?per_page=8`
    : `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs?per_page=10`;

  const runsRes = await directGitHubFetch(endpoint, t);
  if (!runsRes.ok) return { ok: false, runs: [], latestRelease: null };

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

  let artifactFetchCount = 0;
  const runs: GitHubWorkflowRun[] = await Promise.all(
    (data.workflow_runs ?? []).map(async (r) => {
      let artifacts: GitHubArtifact[] = [];
      if (r.status === 'completed' && r.conclusion === 'success' && artifactFetchCount < 5) {
        artifactFetchCount += 1;
        try {
          const artRes = await directGitHubFetch(
            `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs/${r.id}/artifacts`,
            t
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
          // ignore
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

  let latestRelease: GitHubReleaseSummary | null = null;
  try {
    const relRes = await directGitHubFetch(
      `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/latest`,
      t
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
    // ignore
  }

  return { ok: true, runs, latestRelease };
}

export async function ghListRunJobs(
  token: string,
  target: GitHubTarget,
  runId: number
): Promise<{ ok: boolean; jobs: GitHubWorkflowJob[] }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/run-jobs', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, runId }),
    });
    const data = (await res.json()) as { jobs?: GitHubWorkflowJob[] };
    return { ok: res.ok, jobs: Array.isArray(data.jobs) ? data.jobs : [] };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, jobs: [] };

  const jobsRes = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs/${runId}/jobs?per_page=20`,
    t
  );
  if (!jobsRes.ok) return { ok: false, jobs: [] };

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

  const jobs: GitHubWorkflowJob[] = (data.jobs ?? []).map((job) => ({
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

  return { ok: true, jobs };
}

export async function ghRerunWorkflow(
  token: string,
  target: GitHubTarget,
  runId: number
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/run-rerun', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, runId }),
    });
    const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error || 'Could not restart failed build.' };
    return { ok: true, message: data.message || 'Re-run started on GitHub Actions.' };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const basePath = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/runs/${runId}`;
  let rerunRes = await directGitHubFetch(`${basePath}/rerun-failed-jobs`, t, { method: 'POST' });
  if (!rerunRes.ok && (rerunRes.status === 403 || rerunRes.status === 404 || rerunRes.status === 422)) {
    rerunRes = await directGitHubFetch(`${basePath}/rerun`, t, { method: 'POST' });
  }
  if (rerunRes.status === 201 || rerunRes.status === 204 || rerunRes.ok) {
    return { ok: true, message: 'Re-run started on GitHub Actions.' };
  }
  return { ok: false, error: await parseDirectError(rerunRes) };
}

export async function ghDeployAndBuild(
  token: string,
  target: GitHubTarget,
  payload: {
    files: Array<{ path: string; content: string; encoding: 'utf8' | 'base64' }>;
    commitMessage: string;
    triggerWorkflow: boolean;
    workflowId?: string;
  }
): Promise<{
  ok: boolean;
  commitSha?: string;
  actionsUrl?: string;
  repoUrl?: string;
  steps?: GitHubDeployStep[];
  error?: string;
}> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/deploy-and-build', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({
        ...target,
        triggerWorkflow: payload.triggerWorkflow,
        workflowId: payload.workflowId,
        commitMessage: payload.commitMessage,
        files: payload.files,
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      commitSha?: string;
      actionsUrl?: string;
      repoUrl?: string;
      steps?: GitHubDeployStep[];
      error?: string;
    };
    if (!res.ok) return { ok: false, steps: data.steps, error: data.error || 'Failed to send files.' };
    return { ok: true, ...data };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const steps: GitHubDeployStep[] = [];
  const repoRes = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`,
    t
  );
  if (!repoRes.ok) {
    const msg = await parseDirectError(repoRes);
    steps.push({ id: 'verify', label: 'Verify Repository', status: 'error', detail: msg });
    return { ok: false, error: `Repository access failed: ${msg}`, steps };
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

  for (const file of payload.files) {
    const existing = await directCheckFileExists(
      { ...target, branch: effectiveBranch },
      t,
      file.path
    );
    const putBody: Record<string, string> = {
      message: `${payload.commitMessage} (${file.path})`,
      content:
        file.encoding === 'base64'
          ? file.content.replace(/\s+/g, '')
          : utf8ToBase64(file.content),
      branch: effectiveBranch,
    };
    if (existing.sha) putBody.sha = existing.sha;

    const putRes = await directGitHubFetch(
      `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(file.path)}`,
      t,
      { method: 'PUT', body: JSON.stringify(putBody) }
    );
    if (!putRes.ok) {
      const msg = await parseDirectError(putRes);
      steps.push({
        id: 'commit',
        label: 'Push Files to GitHub',
        status: 'error',
        detail: `Failed on ${file.path}: ${msg}`,
      });
      return { ok: false, error: `Failed committing ${file.path}: ${msg}`, steps };
    }
    const putJson = (await putRes.json()) as { commit?: { sha?: string } };
    if (putJson.commit?.sha) latestCommitSha = putJson.commit.sha;
    committedPaths.push(file.path);
  }

  steps.push({
    id: 'commit',
    label: 'Push Files to GitHub',
    status: 'done',
    detail: `Committed ${committedPaths.length} ${committedPaths.length === 1 ? 'file' : 'files'} (${committedPaths.join(', ')})`,
  });

  let workflowUrl = `${repoData.html_url}/actions`;
  if (payload.triggerWorkflow && payload.workflowId) {
    await new Promise((r) => setTimeout(r, 1200));
    const dispatchRes = await directGitHubFetch(
      `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/workflows/${encodeURIComponent(payload.workflowId)}/dispatches`,
      t,
      { method: 'POST', body: JSON.stringify({ ref: effectiveBranch }) }
    );
    if (dispatchRes.status === 204 || dispatchRes.ok) {
      steps.push({
        id: 'dispatch',
        label: 'Trigger Workflow',
        status: 'done',
        detail: `Dispatched workflow on branch "${effectiveBranch}"`,
      });
    } else {
      const msg = await parseDirectError(dispatchRes);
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

  return {
    ok: true,
    commitSha: latestCommitSha,
    actionsUrl: workflowUrl,
    repoUrl: repoData.html_url,
    steps,
  };
}

export async function ghDispatchWorkflow(
  token: string,
  target: GitHubTarget,
  workflowId: string
): Promise<{ ok: boolean; message?: string; actionsUrl?: string; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/dispatch', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, workflowId }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      message?: string;
      actionsUrl?: string;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: data.error || 'Failed to dispatch workflow.' };
    return { ok: true, message: data.message, actionsUrl: data.actionsUrl };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const res = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`,
    t,
    { method: 'POST', body: JSON.stringify({ ref: target.branch }) }
  );
  if (res.status === 204 || res.ok) {
    return {
      ok: true,
      message: `Dispatched workflow on ${target.owner}/${target.repo} (${target.branch}).`,
      actionsUrl: `https://github.com/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions`,
    };
  }
  const msg = await parseDirectError(res);
  return { ok: false, error: msg };
}

export async function ghLoadTree(
  token: string,
  target: GitHubTarget,
  dirPath: string
): Promise<{ ok: boolean; entries: RepoTreeEntry[]; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/tree', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, dirPath }),
    });
    const data = (await res.json()) as { entries?: RepoTreeEntry[]; error?: string };
    if (!res.ok) return { ok: false, entries: [], error: data.error || 'Could not load folder.' };
    return { ok: true, entries: data.entries ?? [] };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, entries: [], error: 'Paste your Classic GitHub token first.' };

  const pathSeg = dirPath ? `/${encodeRepoPath(dirPath)}` : '';
  const res = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents${pathSeg}?ref=${encodeURIComponent(target.branch)}`,
    t
  );
  if (res.status === 404) return { ok: true, entries: [] };
  if (!res.ok) return { ok: false, entries: [], error: await parseDirectError(res) };

  const raw = await res.json();
  if (!Array.isArray(raw)) {
    return { ok: false, entries: [], error: 'Selected path is a file, not a folder.' };
  }

  const entries: RepoTreeEntry[] = (
    raw as Array<{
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

  return { ok: true, entries };
}

export async function ghOpenFile(
  token: string,
  target: GitHubTarget,
  filePath: string
): Promise<{ ok: boolean; file?: RepoOpenFile; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/file', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, filePath }),
    });
    const data = (await res.json()) as { file?: RepoOpenFile; error?: string };
    if (!res.ok || !data.file) return { ok: false, error: data.error || `Unable to open ${filePath}.` };
    return { ok: true, file: data.file };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const res = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(filePath)}?ref=${encodeURIComponent(target.branch)}`,
    t
  );
  if (!res.ok) return { ok: false, error: await parseDirectError(res) };

  const data = (await res.json()) as {
    type?: string;
    name: string;
    path: string;
    sha: string;
    size: number;
    content?: string;
    html_url?: string;
  };
  if (data.type !== 'file') return { ok: false, error: 'Selected path is not a file.' };

  const tooLarge = (data.size ?? 0) > 500_000;
  let isBinary = tooLarge;
  let decoded = '';
  if (!tooLarge && typeof data.content === 'string') {
    const bytes = base64ToBytes(data.content);
    if (looksBinaryBytes(bytes)) {
      isBinary = true;
    } else {
      decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  }

  return {
    ok: true,
    file: {
      name: data.name,
      path: data.path,
      sha: data.sha,
      size: data.size ?? 0,
      isBinary,
      content: decoded,
      htmlUrl: data.html_url || '',
    },
  };
}

export async function ghSaveFile(
  token: string,
  target: GitHubTarget,
  payload: { filePath: string; content: string; sha?: string; commitMessage: string }
): Promise<{ ok: boolean; sha?: string; htmlUrl?: string; commitSha?: string; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/file-save', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, ...payload }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      sha?: string;
      htmlUrl?: string;
      commitSha?: string;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: data.error || `Failed to save ${payload.filePath}.` };
    return { ok: true, sha: data.sha, htmlUrl: data.htmlUrl, commitSha: data.commitSha };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const putBody: Record<string, string> = {
    message: payload.commitMessage || `Update ${payload.filePath}`,
    content: utf8ToBase64(payload.content),
    branch: target.branch,
  };
  if (payload.sha) {
    putBody.sha = payload.sha;
  } else {
    const current = await directCheckFileExists(target, t, payload.filePath);
    if (current.sha) putBody.sha = current.sha;
  }

  const res = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(payload.filePath)}`,
    t,
    { method: 'PUT', body: JSON.stringify(putBody) }
  );
  if (!res.ok) return { ok: false, error: await parseDirectError(res) };

  const saved = (await res.json()) as {
    content?: { sha?: string; html_url?: string };
    commit?: { sha?: string };
  };
  return {
    ok: true,
    sha: saved.content?.sha ?? '',
    htmlUrl: saved.content?.html_url ?? '',
    commitSha: saved.commit?.sha ?? '',
  };
}

export async function ghDeleteFile(
  token: string,
  target: GitHubTarget,
  payload: { filePath: string; sha: string; commitMessage: string }
): Promise<{ ok: boolean; commitSha?: string; error?: string }> {
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/file-delete', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({ ...target, ...payload }),
    });
    const data = (await res.json()) as { ok?: boolean; commitSha?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error || `Failed to delete ${payload.filePath}.` };
    return { ok: true, commitSha: data.commitSha };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, error: 'Paste your Classic GitHub token first.' };

  const res = await directGitHubFetch(
    `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${encodeRepoPath(payload.filePath)}`,
    t,
    {
      method: 'DELETE',
      body: JSON.stringify({
        message: payload.commitMessage || `Delete ${payload.filePath}`,
        sha: payload.sha,
        branch: target.branch,
      }),
    }
  );
  if (!res.ok) return { ok: false, error: await parseDirectError(res) };

  const deleted = (await res.json()) as { commit?: { sha?: string } };
  return { ok: true, commitSha: deleted.commit?.sha ?? '' };
}

export async function ghDownloadArtifact(
  token: string,
  target: GitHubTarget,
  artifact: GitHubArtifact
): Promise<{ ok: boolean; blob?: Blob; fileName: string; error?: string }> {
  const fileName = artifact.name.toLowerCase().endsWith('.zip')
    ? artifact.name
    : `${artifact.name}.zip`;

  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/artifact-download', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({
        ...target,
        artifactId: artifact.id,
        artifactName: artifact.name,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, fileName, error: err.error || 'Failed to download build artifact.' };
    }
    return { ok: true, blob: await res.blob(), fileName };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, fileName, error: 'Paste your Classic GitHub token first.' };

  try {
    const res = await directGitHubFetch(
      `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/actions/artifacts/${artifact.id}/zip`,
      t,
      { method: 'GET' }
    );
    if (!res.ok) return { ok: false, fileName, error: await parseDirectError(res) };
    return { ok: true, blob: await res.blob(), fileName };
  } catch {
    return {
      ok: false,
      fileName,
      error:
        'Browser blocked direct artifact download redirect on static hosting. Tap Logs to download directly from GitHub Actions.',
    };
  }
}

export async function ghDownloadReleaseAsset(
  token: string,
  target: GitHubTarget,
  asset: GitHubReleaseAsset
): Promise<{ ok: boolean; blob?: Blob; fileName: string; error?: string }> {
  const fileName = asset.name;
  const mode = await getMode();
  if (mode === 'server') {
    const res = await fetch('/api/github/release-download', {
      method: 'POST',
      headers: buildServerHeaders(token),
      body: JSON.stringify({
        ...target,
        assetId: asset.id,
        assetName: asset.name,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, fileName, error: err.error || 'Failed to download release asset.' };
    }
    return { ok: true, blob: await res.blob(), fileName };
  }

  const t = requireToken(token);
  if (!t) return { ok: false, fileName, error: 'Paste your Classic GitHub token first.' };

  try {
    const res = await directGitHubFetch(
      `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/assets/${asset.id}`,
      t,
      {
        method: 'GET',
        headers: { Accept: 'application/octet-stream' },
      }
    );
    if (!res.ok) return { ok: false, fileName, error: await parseDirectError(res) };
    return { ok: true, blob: await res.blob(), fileName };
  } catch {
    return {
      ok: false,
      fileName,
      error:
        'Browser blocked direct release download redirect on static GitHub Pages. Open the Releases page on GitHub to save this file.',
    };
  }
}

export async function aiCodeCheckRequest(
  filePath: string,
  content: string
): Promise<{ ok: boolean; report?: CodeCheckReport; error?: string; isStaticHost?: boolean }> {
  const mode = await getMode();
  if (mode === 'static') {
    return {
      ok: false,
      isStaticHost: true,
      error:
        'Instant local code checking is active on GitHub Pages. AI Deep Scan requires running GitPilot with a Node server and GEMINI_API_KEY.',
    };
  }

  try {
    const res = await fetch('/api/code-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath, content }),
    });
    if (!isJsonResponse(res)) {
      return {
        ok: false,
        isStaticHost: true,
        error:
          'Instant local code checking is active. AI Deep Scan requires running GitPilot with a Node server and GEMINI_API_KEY.',
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      report?: CodeCheckReport;
      error?: string;
    };
    if (!res.ok || !data.report) {
      return { ok: false, error: data.error || 'AI Deep Scan could not complete.' };
    }
    return { ok: true, report: data.report };
  } catch {
    return { ok: false, error: 'Network error while contacting AI Deep Scan.' };
  }
}
