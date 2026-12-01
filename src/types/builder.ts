export interface DroppedProjectFile {
  id: string;
  repoPath: string;
  fileName: string;
  content: string; // UTF-8 string or raw base64
  encoding: 'utf8' | 'base64';
  sizeBytes: number;
  mimeType?: string;
}

export interface SavedWorkspace {
  id: string;
  label: string;
  updatedAt: string;
  repoOwner: string;
  repoName: string;
  repoBranch: string;
}

export interface GitHubRepoSummary {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
  updatedAt: string;
}

export interface GitHubWorkflowInfo {
  id: number;
  name: string;
  path: string; // e.g. ".github/workflows/build.yml"
  fileName: string; // e.g. "build.yml"
  state: string;
  htmlUrl: string;
}

export interface GitHubDeployStep {
  id: string;
  label: string;
  status: 'done' | 'warning' | 'error';
  detail: string;
}

export interface GitHubArtifact {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
}

export interface GitHubWorkflowRun {
  id: number;
  runNumber: number;
  workflowName: string;
  status: string;
  conclusion: string | null;
  branch: string;
  sha: string;
  fullSha?: string;
  event: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
  artifacts: GitHubArtifact[];
}

export interface GitHubJobStep {
  number: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface GitHubWorkflowJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  htmlUrl: string;
  steps: GitHubJobStep[];
}

export interface GitHubReleaseAsset {
  id: number;
  name: string;
  sizeInBytes: number;
  contentType: string;
}

export interface GitHubReleaseSummary {
  id: number;
  tagName: string;
  name: string;
  publishedAt: string;
  htmlUrl: string;
  assets: GitHubReleaseAsset[];
}

export interface RepoVerifyResult {
  ok: boolean;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  canPush: boolean;
  workflowsCount: number;
}

export interface RepoTreeEntry {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
  sha: string;
  htmlUrl: string;
}

export interface RepoOpenFile {
  name: string;
  path: string;
  sha: string;
  size: number;
  isBinary: boolean;
  content: string;
  htmlUrl: string;
}

export interface CodeCheckIssue {
  severity: 'error' | 'warning' | 'info';
  line?: number;
  title: string;
  detail: string;
  fixHint?: string;
}

export interface CodeAlternative {
  current: string;
  suggested: string;
  why: string;
}

export interface CodeCheckReport {
  source: 'local' | 'ai';
  language: string;
  summary: string;
  issues: CodeCheckIssue[];
  alternatives: CodeAlternative[];
  fixedCode?: string;
}

export interface CachedCodeCheckEntry {
  signature: string;
  report: CodeCheckReport;
}

export interface StagedFileCheckStatus {
  id: string;
  repoPath: string;
  source: 'local' | 'ai';
  errorCount: number;
  warningCount: number;
  alternativeCount: number;
  hasAiFix: boolean;
  fixedCode?: string;
}

export interface StagedCodeCheckSummary {
  textFileCount: number;
  aiScannedCount: number;
  totalErrors: number;
  totalWarnings: number;
  totalAlternatives: number;
  filesWithErrors: StagedFileCheckStatus[];
  fixableFiles: StagedFileCheckStatus[];
  byFileId: Record<string, StagedFileCheckStatus>;
}
