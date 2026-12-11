import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalClones } from './local-clones.js';

const repository = { id: 'synthetic-id', name: 'synthetic-repo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/synthetic-id' };
let fixture: string;
let workspace: string;
let elsewhere: string;
let store: string;

async function createClone(path: string, remote = 'https://fstq.visualstudio.com/Projet/_git/synthetic-repo') {
  await mkdir(path, { recursive: true });
  const git = (...args: string[]) => execa('git', args, { cwd: path, env: {
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  } });
  await git('init');
  await git('remote', 'add', 'origin', remote);
  await git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '--allow-empty', '-m', 'fixture');
}

beforeEach(async () => {
  fixture = await mkdtemp(join(tmpdir(), 'nexus-local-clones-test-'));
  workspace = join(fixture, 'workspace');
  elsewhere = join(fixture, 'ailleurs', 'mon-clone');
  store = join(fixture, 'state', 'repository-paths.json');
  await mkdir(workspace);
}, 30_000);

afterEach(async () => { await rm(fixture, { recursive: true, force: true }); });

describe('clones locaux mémorisés', () => {
  it('demande le chemin si le clone est introuvable, puis mémorise un chemin vérifié hors du dossier des dépôts', async () => {
    const clones = new LocalClones(store, workspace);
    expect(await clones.resolve(repository)).toMatchObject({ status: 'missing', reason: expect.stringContaining('Indique le chemin') });
    await createClone(elsewhere);
    const remembered = await clones.remember(repository, elsewhere);
    expect(remembered).toMatchObject({ status: 'found', source: 'saved' });
    expect(await new LocalClones(store, workspace).resolve(repository)).toMatchObject({ status: 'found', source: 'saved', clone: { path: remembered.clone.path } });
    expect(JSON.parse(await readFile(store, 'utf8'))).toMatchObject({ version: 1, paths: { [repository.id]: { path: remembered.clone.path } } });
  }, 60_000);

  it('refuse un clone dont le remote ne correspond pas au dépôt Azure DevOps', async () => {
    await createClone(elsewhere, 'https://fstq.visualstudio.com/Autre/_git/synthetic-repo');
    await expect(new LocalClones(store, workspace).remember(repository, elsewhere)).rejects.toThrow('ne correspond pas');
    await expect(readFile(store, 'utf8')).rejects.toThrow();
  }, 60_000);

  it('trouve le clone dans le dossier des dépôts, puis oublie un chemin devenu invalide et le redemande', async () => {
    const clones = new LocalClones(store, workspace);
    await createClone(join(workspace, repository.name));
    expect(await clones.resolve(repository)).toMatchObject({ status: 'found', source: 'workspace' });
    await rename(join(workspace, repository.name), join(fixture, 'déplacé'));
    const missing = await clones.resolve(repository);
    expect(missing).toMatchObject({ status: 'missing', previousPath: expect.stringContaining(repository.name), reason: expect.stringContaining('n’est plus valide') });
    expect(JSON.parse(await readFile(store, 'utf8')).paths).toEqual({});
    expect(await clones.resolve(repository)).toMatchObject({ status: 'missing', reason: expect.stringContaining('Clone introuvable') });
  }, 60_000);
});
