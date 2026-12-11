import { link, mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createImplementationWorktree, defaultBaseBranch, inspectImplementationRepository, listBaseBranches, listSnapshot, readSnapshot, readWorktreeFile, refreshBaseBranch, resolveImplementationRevision, worktreeDiff, writeWorktreeFile } from './implementation-repository.js';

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
  it('prépare une revue avec plus de cent fichiers et un diff de plus de 200 000 caractères', async () => {
    const names = Array.from({ length: 101 }, (_, index) => `f${index}.txt`);
    await Promise.all(names.map((name) => writeFile(join(repo, name), 'avant\n')));
    await git('add', ...names);
    await git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-m', 'fixture revue');
    const inspected = await inspectImplementationRepository(fixture, repository);
    const tree = await createImplementationWorktree(fixture, repository, inspected.head, 1, join(fixture, 'worktrees'));
    await Promise.all(names.map((name) => writeFile(join(tree.path, name), `${'x'.repeat(2100)}\n`)));
    const diff = await worktreeDiff(tree.path);
    expect(diff.length).toBeGreaterThan(200_000);
    expect(diff).toContain('b/f0.txt');
    expect(diff).toContain('b/f100.txt');
  }, 120_000);

  it('utilise une branche distante locale comme base sans changer le clone', async () => {
    const first = (await git('rev-parse', 'HEAD')).stdout;
    await git('update-ref', 'refs/remotes/origin/projet/tr-manage', first);
    await writeFile(join(repo, 'example.txt'), 'nouvelle révision\n');
    await git('add', 'example.txt');
    await git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-m', 'autre révision');
    const inspected = await inspectImplementationRepository(fixture, repository);
    expect(await resolveImplementationRevision(inspected, 'origin/projet/tr-manage')).toBe(first);
    const tree = await createImplementationWorktree(fixture, repository, first, 9, join(fixture, 'worktrees'), 'origin/projet/tr-manage');
    expect((await readWorktreeFile(tree.path, 'example.txt')).replace(/\r\n/g, '\n')).toBe('original\n');
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('nouvelle révision\n');
    await expect(resolveImplementationRevision(inspected, '--help')).rejects.toThrow('Branche invalide');
  }, 60_000);

  it('met à jour la branche de base depuis origin et se replie sur la référence locale sans réseau', async () => {
    const bare = join(fixture, 'remote.git');
    await execa('git', ['init', '--bare', bare]);
    await git('push', bare, 'HEAD:refs/heads/main', 'HEAD:refs/heads/release/2026');
    const head = (await git('rev-parse', 'HEAD')).stdout.trim();
    const inspected = await inspectImplementationRepository(fixture, repository);
    await git('config', `url.${bare}.insteadOf`, 'https://fstq.visualstudio.com/Projet/_git/synthetic-repo');
    expect(await refreshBaseBranch(inspected, 'origin/release/2026')).toEqual({ ref: 'origin/release/2026', fetched: true });
    expect(await resolveImplementationRevision(inspected, 'origin/release/2026')).toBe(head);
    await refreshBaseBranch(inspected, 'main');
    expect(await listBaseBranches(inspected)).toEqual(expect.arrayContaining(['origin/main', 'origin/release/2026']));
    expect(await defaultBaseBranch(inspected)).toBe('origin/main');
    await git('config', '--unset', `url.${bare}.insteadOf`);
    await git('config', `url.${join(fixture, 'absent.git')}.insteadOf`, 'https://fstq.visualstudio.com/Projet/_git/synthetic-repo');
    const offline = await refreshBaseBranch(inspected, 'release/2026');
    expect(offline).toMatchObject({ ref: 'origin/release/2026', fetched: false, warning: expect.stringContaining('version locale') });
    await expect(refreshBaseBranch(inspected, 'inconnue')).rejects.toThrow('introuvable');
    await expect(refreshBaseBranch(inspected, '--upload-pack=x')).rejects.toThrow('Branche invalide');
    await git('config', '--unset', `url.${join(fixture, 'absent.git')}.insteadOf`);
    const tree = await createImplementationWorktree({ clonePath: repo }, repository, head, 7, join(fixture, 'worktrees'), 'origin/release/2026', 'bugfix');
    expect(tree.branch).toMatch(/^bugfix\/7-/);
  }, 120_000);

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
