import { link, mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createImplementationWorktree, inspectImplementationRepository, listSnapshot, readSnapshot, readWorktreeFile, worktreeDiff, writeWorktreeFile } from './implementation-repository.js';

const repository = { id: 'synthetic-id', name: 'synthetic-repo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/synthetic-id' };
let fixture: string;
let repo: string;

async function git(...args: string[]) {
  return execa('git', args, { cwd: repo, env: {
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  } });
}

beforeEach(async () => {
  fixture = await mkdtemp(join(tmpdir(), 'nexus-implementation-test-'));
  repo = join(fixture, repository.name);
  await mkdir(repo);
  await git('init');
  await git('remote', 'add', 'origin', 'https://fstq.visualstudio.com/Projet/_git/synthetic-repo');
  await writeFile(join(repo, 'example.txt'), 'original\n');
  await writeFile(join(repo, '.env'), 'fixture-secret\n');
  await git('add', 'example.txt', '.env');
  await git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-m', 'fixture');
}, 30_000);

afterEach(async () => { await rm(fixture, { recursive: true, force: true }); });

describe('dépôt d’implémentation', () => {
  it('lit la révision confirmée et refuse les chemins sensibles', async () => {
    const inspected = await inspectImplementationRepository(fixture, repository);
    await writeFile(join(repo, 'example.txt'), 'travail local\n');
    expect(await listSnapshot(inspected)).toEqual(['example.txt']);
    expect(await readSnapshot(inspected, 'example.txt')).toBe('original\n');
    await expect(readSnapshot(inspected, '.env')).rejects.toThrow('interdit');
    await expect(readSnapshot(inspected, '../example.txt')).rejects.toThrow('interdit');
    await git('remote', 'set-url', 'origin', 'https://fstq.visualstudio.com/Autre/_git/synthetic-repo');
    await expect(inspectImplementationRepository(fixture, repository)).rejects.toThrow('ne correspond pas');
  }, 30_000);

  it('crée une branche isolée sans toucher aux modifications existantes et bloque les filtres externes', async () => {
    await writeFile(join(repo, '.gitattributes'), '*.txt filter=example\n');
    await git('add', '.gitattributes');
    await git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-m', 'fixture attributes');
    await git('config', 'filter.example.smudge', 'command-that-must-not-run');
    await git('config', 'filter.example.clean', 'command-that-must-not-run');
    await git('config', 'filter.example.required', 'true');
    await writeFile(join(repo, 'example.txt'), 'modification locale\n');
    const inspected = await inspectImplementationRepository(fixture, repository);
    expect(inspected.dirty).toBe(true);
    await expect(createImplementationWorktree(fixture, repository, '0'.repeat(40), 1, join(fixture, 'worktrees')))
      .rejects.toThrow('révision du dépôt a changé');
    const tree = await createImplementationWorktree(fixture, repository, inspected.head, 1, join(fixture, 'worktrees'));
    expect(tree.branch).toMatch(/^nexus\/1-/);
    expect((await readWorktreeFile(tree.path, 'example.txt')).replace(/\r\n/g, '\n')).toBe('original\n');
    await writeWorktreeFile(tree.path, 'example.txt', 'modifié\n');
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('modification locale\n');
    expect(await readWorktreeFile(tree.path, 'example.txt')).toBe('modifié\n');
    await writeFile(join(tree.path, '.env'), 'fixture-secret-modifié\n');
    const diff = await worktreeDiff(tree.path);
    expect(diff).toContain('modifié');
    expect(diff).not.toContain('fixture-secret');
    await expect(writeWorktreeFile(tree.path, '.git', 'x')).rejects.toThrow('interdit');
    await expect(writeWorktreeFile(tree.path, '.git.', 'x')).rejects.toThrow('interdit');
    await expect(writeWorktreeFile(tree.path, '../outside', 'x')).rejects.toThrow('interdit');
    const outside = join(fixture, 'outside.txt');
    await writeFile(outside, 'original externe');
    await unlink(join(tree.path, 'example.txt'));
    await link(outside, join(tree.path, 'example.txt'));
    await expect(readWorktreeFile(tree.path, 'example.txt')).rejects.toThrow('liens physiques');
    await expect(worktreeDiff(tree.path)).rejects.toThrow('liens physiques');
    await writeWorktreeFile(tree.path, 'example.txt', 'remplacé');
    expect(await readFile(outside, 'utf8')).toBe('original externe');
  }, 30_000);
});
