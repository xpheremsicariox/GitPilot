import type { CodeAlternative, CodeCheckIssue, CodeCheckReport } from '../types/builder';

export function getCodeContentSignature(filePath: string, content: string): string {
  return `${filePath}::${content.length}::${content.slice(0, 64)}::${content.slice(-64)}`;
}

export function detectLanguageFromPath(filePath: string): string {
  const base = (filePath.split('/').pop() ?? filePath).toLowerCase();
  if (base === 'dockerfile') return 'Dockerfile';
  if (base === 'makefile') return 'Makefile';
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : '';
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript (React)',
    js: 'JavaScript',
    jsx: 'JavaScript (React)',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    cs: 'C#',
    csproj: 'MSBuild XML',
    py: 'Python',
    lua: 'Lua',
    json: 'JSON',
    yml: 'YAML',
    yaml: 'YAML',
    xml: 'XML',
    html: 'HTML',
    htm: 'HTML',
    css: 'CSS',
    scss: 'SCSS',
    ini: 'INI',
    cfg: 'Config',
    sh: 'Shell',
    ps1: 'PowerShell',
    sql: 'SQL',
    md: 'Markdown',
    go: 'Go',
    rs: 'Rust',
    java: 'Java',
    kt: 'Kotlin',
    cpp: 'C++',
    c: 'C',
    php: 'PHP',
    rb: 'Ruby',
    toml: 'TOML',
  };
  return map[ext] || (ext ? ext.toUpperCase() : 'Text');
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'GitHub Personal Access Token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { label: 'Fine-Grained GitHub Token', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
  { label: 'Secret API Key (sk-...)', regex: /\bsk-(?:live|test|proj)?[A-Za-z0-9_-]{20,}\b/ },
  { label: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

function checkBrackets(content: string): CodeCheckIssue[] {
  const issues: CodeCheckIssue[] = [];
  const stack: Array<{ ch: string; line: number }> = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let line = 1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    const next = content[i + 1];

    if (ch === '\n') {
      line += 1;
      inLineComment = false;
      continue;
    }

    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (!inSingle && !inDouble && !inTemplate) {
      if (ch === '/' && next === '/') {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
        continue;
      }
    }

    if (ch === '\\' && (inSingle || inDouble || inTemplate)) {
      i += 1;
      continue;
    }

    if (ch === "'" && !inDouble && !inTemplate) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !inTemplate) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '`' && !inSingle && !inDouble) {
      inTemplate = !inTemplate;
      continue;
    }

    if (inSingle || inDouble || inTemplate) continue;

    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push({ ch, line });
    } else if (ch === ')' || ch === ']' || ch === '}') {
      const top = stack.pop();
      if (!top) {
        issues.push({
          severity: 'error',
          line,
          title: `Unexpected closing "${ch}"`,
          detail: `Found "${ch}" on line ${line} with no matching opening delimiter.`,
          fixHint: `Remove the extra "${ch}" or add its matching "${pairs[ch]}".`,
        });
        break;
      }
      if (top.ch !== pairs[ch]) {
        issues.push({
          severity: 'error',
          line,
          title: `Mismatched delimiter "${top.ch}" and "${ch}"`,
          detail: `Opened "${top.ch}" on line ${top.line} but closed with "${ch}" on line ${line}.`,
          fixHint: `Close "${top.ch}" before closing "${ch}".`,
        });
        break;
      }
    }
  }

  if (issues.length === 0 && stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    issues.push({
      severity: 'error',
      line: unclosed.line,
      title: `Unclosed "${unclosed.ch}"`,
      detail: `Delimiter "${unclosed.ch}" opened on line ${unclosed.line} is never closed.`,
      fixHint: `Add the missing closing delimiter before the end of the file.`,
    });
  }

  return issues;
}

/**
 * Fast, offline instant code diagnostics run immediately in the browser on any text file.
 * Checks JSON syntax, YAML / GitHub Actions workflow sanity, XML structure, bracket balance,
 * merge conflict markers, and accidental hardcoded secret tokens.
 */
export function runLocalCodeCheck(filePath: string, content: string): CodeCheckReport {
  const language = detectLanguageFromPath(filePath);
  const lowerPath = filePath.toLowerCase();
  const lines = content.split('\n');
  const issues: CodeCheckIssue[] = [];
  const alternatives: CodeAlternative[] = [];

  // 1. Git merge conflict markers
  for (let i = 0; i < lines.length; i += 1) {
    if (/^(<<<<<<<|=======|>>>>>>>)/.test(lines[i])) {
      issues.push({
        severity: 'error',
        line: i + 1,
        title: 'Unresolved Git merge conflict marker',
        detail: `Line ${i + 1} contains "${lines[i].slice(0, 12)}".`,
        fixHint: 'Resolve the conflict and remove all <<<<<<< / ======= / >>>>>>> markers.',
      });
      break;
    }
  }

  // 2. Accidental hardcoded secret tokens
  for (let i = 0; i < lines.length; i += 1) {
    for (const pat of SECRET_PATTERNS) {
      if (pat.regex.test(lines[i])) {
        issues.push({
          severity: 'error',
          line: i + 1,
          title: `Possible hardcoded ${pat.label}`,
          detail: `Detected a sensitive key pattern on line ${i + 1}. Never commit real secrets to GitHub.`,
          fixHint: 'Move the value to GitHub Actions Secrets or an environment variable.',
        });
        alternatives.push({
          current: `Hardcoded ${pat.label} in source`,
          suggested: 'Environment variable or ${{ secrets.* }}',
          why: 'Keeps credentials out of Git history and prevents automatic token revocation.',
        });
        break;
      }
    }
  }

  // 3. JSON strict syntax validation
  if (lowerPath.endsWith('.json')) {
    try {
      JSON.parse(content);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON syntax';
      issues.push({
        severity: 'error',
        title: 'Invalid JSON syntax',
        detail: msg,
        fixHint: 'Check for trailing commas, unquoted keys, or missing closing braces.',
      });
    }
  }

  // 4. YAML & GitHub Actions workflow checks
  if (lowerPath.endsWith('.yml') || lowerPath.endsWith('.yaml')) {
    let tabLine: number | null = null;
    for (let i = 0; i < lines.length; i += 1) {
      if (/^\t/.test(lines[i])) {
        tabLine = i + 1;
        break;
      }
    }
    if (tabLine !== null) {
      issues.push({
        severity: 'error',
        line: tabLine,
        title: 'Tab indentation in YAML',
        detail: `Line ${tabLine} starts with a tab character. YAML requires spaces for indentation.`,
        fixHint: 'Replace leading tabs with 2 spaces.',
      });
    }

    if (lowerPath.includes('.github/workflows/')) {
      if (!/^\s*on\s*:/m.test(content)) {
        issues.push({
          severity: 'error',
          title: 'Missing workflow "on:" trigger',
          detail: 'GitHub Actions workflows require an "on:" block (such as push or workflow_dispatch).',
          fixHint: 'Add "on: [push, workflow_dispatch]" near the top of the workflow.',
        });
      }
      if (!/^\s*jobs\s*:/m.test(content)) {
        issues.push({
          severity: 'error',
          title: 'Missing workflow "jobs:" section',
          detail: 'GitHub Actions workflows must define at least one job under "jobs:".',
        });
      }
      if (!/workflow_dispatch/m.test(content)) {
        issues.push({
          severity: 'info',
          title: 'Manual trigger not enabled',
          detail: 'Adding "workflow_dispatch:" lets you launch this workflow with one tap from GitPilot.',
        });
      }
      if (/actions\/checkout@v[123]\b/.test(content)) {
        alternatives.push({
          current: 'actions/checkout@v1–v3',
          suggested: 'actions/checkout@v4',
          why: 'Runs on modern Node 20 runtime and avoids GitHub Actions deprecation warnings.',
        });
      }
      if (/actions\/upload-artifact@v[123]\b/.test(content)) {
        alternatives.push({
          current: 'actions/upload-artifact@v1–v3',
          suggested: 'actions/upload-artifact@v4',
          why: 'v3 is deprecated on GitHub Actions; v4 is significantly faster and supported.',
        });
      }
    }
  }

  // 5. XML / csproj well-formedness check via DOMParser
  if (lowerPath.endsWith('.xml') || lowerPath.endsWith('.csproj') || lowerPath.endsWith('.svg')) {
    if (typeof DOMParser !== 'undefined' && content.trim().length > 0) {
      try {
        const doc = new DOMParser().parseFromString(content, 'application/xml');
        const parseErr = doc.querySelector('parsererror');
        if (parseErr) {
          issues.push({
            severity: 'error',
            title: 'Malformed XML structure',
            detail: parseErr.textContent?.split('\n')[0]?.trim() || 'Unclosed or mismatched XML tag.',
            fixHint: 'Verify every opening tag has a matching closing tag and special chars (&, <) are escaped.',
          });
        }
      } catch {
        // skip parser fallback
      }
    }
  }

  // 6. Bracket & brace balance for C-like / JS / TS / C# / CSS / Java / Go / Rust files
  if (/\.(cs|js|jsx|ts|tsx|mjs|cjs|css|scss|java|kt|go|rs|cpp|c|h|php)$/.test(lowerPath)) {
    issues.push(...checkBrackets(content));
  }

  // 7. Quick common modern alternatives hints for JS/TS/Python/C#
  if (/\.(js|jsx|ts|tsx)$/.test(lowerPath)) {
    if (/\bvar\s+[a-zA-Z_$]/.test(content)) {
      alternatives.push({
        current: 'var declarations',
        suggested: 'const / let',
        why: 'Block-scoped variables avoid hoisting bugs and make mutability intent explicit.',
      });
    }
    if (/document\.write\s*\(/.test(content)) {
      issues.push({
        severity: 'warning',
        title: 'Avoid document.write()',
        detail: 'document.write() blocks parsing and can overwrite the entire document.',
      });
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;

  let summary = 'Instant check passed with no local syntax issues. Run AI Deep Scan for deeper review and better alternatives.';
  if (errorCount > 0) {
    summary = `Found ${errorCount} local error${errorCount === 1 ? '' : 's'}${warnCount > 0 ? ` and ${warnCount} warning${warnCount === 1 ? '' : 's'}` : ''}.`;
  } else if (warnCount > 0) {
    summary = `Found ${warnCount} warning${warnCount === 1 ? '' : 's'} locally.`;
  }

  return {
    source: 'local',
    language,
    summary,
    issues,
    alternatives,
  };
}
