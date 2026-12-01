import { execa } from 'execa';
import type { GitRemote, RepoContext } from './types.js';

function parseRemote(url: string): GitRemote | null {
  const trimmed = url.trim().replace(/\.git$/, '');
  // git@host:owner/repo  (SSH shorthand)
  const sshMatch = /^[^@]+@[^:]+:(?<owner>[^/]+)\/(?<repo>.+)$/.exec(trimmed);
  const sshOwner = sshMatch?.groups?.owner;
  const sshRepo = sshMatch?.groups?.repo;
  if (sshOwner && sshRepo) {
    return { owner: sshOwner, repo: sshRepo, url };
  }
  // https://host/owner/repo  or  ssh://git@host/owner/repo
  try {
    const parsed = new URL(trimmed);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const repo = parts.pop();
    const owner = parts.pop();
    if (owner && repo) {
      return { owner, repo, url };
    }
  } catch {
    // not a URL-shaped remote, give up
  }
  return null;
}

async function runGit(args: string[], cwd: string): Promise<string | null> {
  try {
    const result = await execa('git', args, { cwd });
    return result.stdout.trim();
  } catch {
    return null;
  }
}

export async function detectGitContext(cwd: string): Promise<RepoContext> {
  const rootDir = await runGit(['rev-parse', '--show-toplevel'], cwd);
  if (!rootDir) {
    return { inGitRepo: false, cwd };
  }

  const [remoteUrl, branch, statusOutput] = await Promise.all([
    runGit(['remote', 'get-url', 'origin'], rootDir),
    runGit(['branch', '--show-current'], rootDir),
    runGit(['status', '--porcelain'], rootDir),
  ]);

  return {
    inGitRepo: true,
    rootDir,
    cwd,
    remote: remoteUrl ? parseRemote(remoteUrl) : null,
    branch: branch ?? '(detached)',
    isClean: (statusOutput ?? '').length === 0,
    detectedStacks: [],
    detectedMarkers: {},
  };
}
