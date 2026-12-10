import { execa } from 'execa';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectGitContext } from './git.js';

describe('detectGitContext', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hub-git-test-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('retourne inGitRepo=false hors d\'un repo git', async () => {
    const result = await detectGitContext(dir);
    expect(result.inGitRepo).toBe(false);
  });

  it('detecte le remote, la branche et le statut propre dans un vrai repo', async () => {
    await execa('git', ['init', '--initial-branch=main'], { cwd: dir });
    await execa('git', ['remote', 'add', 'origin', 'https://github.com/acme/widgets.git'], { cwd: dir });
    await execa('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execa('git', ['config', 'user.name', 'Test'], { cwd: dir });
    await execa('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir });

    const result = await detectGitContext(dir);
    expect(result.inGitRepo).toBe(true);
    if (!result.inGitRepo) throw new Error('unreachable');
    expect(result.remote).toEqual({ owner: 'acme', repo: 'widgets', url: 'https://github.com/acme/widgets.git' });
    expect(result.branch).toBe('main');
    expect(result.isClean).toBe(true);
  }, 20_000);

  it('detecte un statut sale et un remote SSH', async () => {
    await execa('git', ['init', '--initial-branch=main'], { cwd: dir });
    await execa('git', ['remote', 'add', 'origin', 'git@github.com:acme/widgets.git'], { cwd: dir });
    await execa('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execa('git', ['config', 'user.name', 'Test'], { cwd: dir });
    await execa('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'untracked.txt'), 'x');

    const result = await detectGitContext(dir);
    if (!result.inGitRepo) throw new Error('unreachable');
    expect(result.remote).toEqual({ owner: 'acme', repo: 'widgets', url: 'git@github.com:acme/widgets.git' });
    expect(result.isClean).toBe(false);
  }, 20_000);

  it('remote=null quand il n\'y a pas de remote origin', async () => {
    await execa('git', ['init', '--initial-branch=main'], { cwd: dir });
    await execa('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execa('git', ['config', 'user.name', 'Test'], { cwd: dir });
    await execa('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir });

    const result = await detectGitContext(dir);
    if (!result.inGitRepo) throw new Error('unreachable');
    expect(result.remote).toBeNull();
  }, 20_000);
});
