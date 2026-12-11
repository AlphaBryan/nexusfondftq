import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execa } from 'execa';
import type { Repository } from './repository-associations.js';
import { AZURE_ORGANIZATION } from './config.js';

const MAX_FILE_BYTES = 500_000;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safePath(value: string): string {
  if (!value || value.includes('\0') || isAbsolute(value) || /^[A-Za-z]:/.test(value)) throw new Error('Chemin de fichier invalide.');
  const parts = value.replace(/\\/g, '/').split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes(':')
    || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    || /^\.git$/i.test(part) || /^\.env(?:\.|$)/i.test(part)
    || /(?:^|[._-])(?:secret|credential|private[-_]?key)(?:[._-]|$)/i.test(part)
    || /\.(?:pem|pfx|p12|key)$/i.test(part))) {
    throw new Error('Ce chemin est interdit ou peut contenir des secrets.');
  }
  return parts.join('/');
}

function matchesRemote(value: string, repository: Repository): boolean {
  const ssh = /^git@ssh\.dev\.azure\.com:v3\/fstq\/([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(value.trim());
  let project: string;
  let repo: string;
  if (ssh) {
    try { project = decodeURIComponent(ssh[1]!); repo = decodeURIComponent(ssh[2]!); }
    catch { return false; }
  } else {
    let url: URL;
    try { url = new URL(value.trim()); } catch { return false; }
    if (url.password || url.search || url.hash) return false;
    const parts = url.pathname.split('/').filter(Boolean);
    const configured = new URL(AZURE_ORGANIZATION);
    const configuredAccount = configured.hostname === 'dev.azure.com'
      ? configured.pathname.split('/').filter(Boolean)[0]
      : configured.hostname.slice(0, -'.visualstudio.com'.length);
    if (url.protocol === 'ssh:' && url.username === 'git' && url.hostname.toLowerCase() === 'ssh.dev.azure.com'
      && parts[0]?.toLowerCase() === 'v3' && parts[1]?.toLowerCase() === configuredAccount?.toLowerCase() && parts.length === 4) {
      parts.splice(0, 2);
      parts.splice(1, 0, '_git');
    } else {
      if (url.protocol !== 'https:') return false;
      if (url.origin === 'https://dev.azure.com'
        && parts[0]?.toLowerCase() === configuredAccount?.toLowerCase()) parts.shift();
      else if (url.origin !== configured.origin) return false;
    }
    if (parts.length !== 3 || parts[1]?.toLowerCase() !== '_git') return false;
    try {
      project = decodeURIComponent(parts[0]!);
      repo = decodeURIComponent(parts[2]!).replace(/\.git$/i, '');
    } catch { return false; }
  }
  return project.toLowerCase() === repository.project.toLowerCase()
    && [repository.name.toLowerCase(), repository.id.toLowerCase()].includes(repo.toLowerCase());
}

async function git(root: string, args: string[], reject = true) {
  return execa('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: root, timeout: 30_000, maxBuffer: 8_000_000, reject, stripFinalNewline: false,
    env: { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
}

async function gitWithoutFilters(root: string, args: string[]) {
  const filters = await git(root, ['config', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|smudge|process)$'], false);
  if (filters.exitCode !== 0 && filters.exitCode !== 1) throw new Error('Impossible de vérifier les filtres Git.');
  const names = new Set<string>();
  for (const entry of filters.stdout.split(/\r?\n/).filter(Boolean)) {
    const match = /^filter\.([a-z0-9._-]+)\.(?:clean|smudge|process)$/i.exec(entry);
    if (!match) throw new Error('Un filtre Git ne peut pas être désactivé de façon sûre.');
    names.add(match[1]!);
  }
  const overrides = [...names].flatMap((name) => [
    '-c', `filter.${name}.clean=`, '-c', `filter.${name}.smudge=`,
    '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`,
  ]);
  return git(root, [...overrides, ...args]);
}

export interface ImplementationRepository {
  path: string;
  head: string;
  dirty: boolean;
}

export async function resolveImplementationRevision(repository: ImplementationRepository, branch: string): Promise<string> {
  const ref = branch.trim();
  if (ref !== 'HEAD' && (!/^[A-Za-z0-9._/-]+$/.test(ref) || ref.startsWith('-'))) {
    throw new Error('Branche invalide : utilise HEAD, une branche locale ou origin/nom.');
  }
  const resolvedRef = ref === 'HEAD' || ref.startsWith('refs/') || ref.startsWith('origin/') ? ref : `refs/heads/${ref}`;
  if (resolvedRef.startsWith('refs/') && !/^refs\/(?:heads|remotes)\//.test(resolvedRef)) throw new Error('Référence Git non autorisée.');
  const result = await git(repository.path, ['rev-parse', '--verify', '--end-of-options', `${resolvedRef}^{commit}`]);
  const head = result.stdout.trim();
  if (!/^[0-9a-f]{40,64}$/i.test(head)) throw new Error('Révision Git invalide.');
  return head;
}

export async function inspectImplementationRepository(workspaceRoot: string, repository: Repository): Promise<ImplementationRepository> {
  if (!repository.name || repository.name === '.' || repository.name === '..'
    || basename(repository.name) !== repository.name || /[\\/:]/.test(repository.name)) {
    throw new Error('Nom de dépôt local invalide.');
  }
  const parent = await realpath(workspaceRoot);
  const candidate = join(parent, repository.name);
  const info = await lstat(candidate).catch((error: unknown) => {
    throw new Error(`Clone local de ${repository.name} inaccessible : ${message(error)}`);
  });
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Le clone local doit être un dossier et non un lien.');
  const path = await realpath(candidate);
  if (dirname(path) !== parent) throw new Error('Le clone local est hors du dossier des dépôts.');
  return verifyClone(path, repository);
}

/** Vérifie un clone situé à un chemin absolu quelconque (choisi par l'utilisateur). */
export async function inspectLocalClone(location: string, repository: Repository): Promise<ImplementationRepository> {
  if (!location || location.includes('\0') || !isAbsolute(location)) throw new Error('Indique le chemin absolu du clone local.');
  const info = await lstat(location).catch((error: unknown) => {
    throw new Error(`Clone local inaccessible : ${message(error)}`);
  });
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Le clone local doit être un dossier et non un lien.');
  return verifyClone(await realpath(location), repository);
}

async function verifyClone(path: string, repository: Repository): Promise<ImplementationRepository> {
  let root: string;
  let remote: string;
  let head: string;
  let status: string;
  try {
    const results = await Promise.all([
      git(path, ['rev-parse', '--show-toplevel']), git(path, ['remote', 'get-url', 'origin']),
      git(path, ['rev-parse', '--verify', 'HEAD^{commit}']), gitWithoutFilters(path, ['status', '--porcelain', '--untracked-files=normal']),
    ]);
    [root, remote, head, status] = results.map((result) => result.stdout.trim()) as [string, string, string, string];
  } catch (error) {
    throw new Error(`Impossible de vérifier le clone local : ${message(error)}`);
  }
  if (resolve(await realpath(root)) !== resolve(path)) throw new Error('Le dossier sélectionné n’est pas la racine du clone Git.');
  if (!matchesRemote(remote, repository)) throw new Error('Le remote origin du clone ne correspond pas au dépôt Azure DevOps confirmé.');
  if (!/^[0-9a-f]{40,64}$/i.test(head)) throw new Error('Révision Git invalide.');
  return { path, head, dirty: Boolean(status) };
}

export async function listSnapshot(repository: ImplementationRepository): Promise<string[]> {
  const result = await git(repository.path, ['ls-tree', '-r', '--name-only', '-z', repository.head]);
  return result.stdout.split('\0').filter((name) => {
    try { safePath(name); return true; } catch { return false; }
  }).slice(0, 5000);
}

export async function readSnapshot(repository: ImplementationRepository, filename: string): Promise<string> {
  const path = safePath(filename);
  const result = await git(repository.path, ['show', `${repository.head}:${path}`]);
  if (Buffer.byteLength(result.stdout) > MAX_FILE_BYTES || result.stdout.includes('\0')) throw new Error('Fichier binaire ou trop volumineux.');
  return result.stdout;
}

export async function listWorktree(root: string): Promise<string[]> {
  const result = await git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
  return [...new Set(result.stdout.split('\0').filter((name) => {
    try { safePath(name); return true; } catch { return false; }
  }))].slice(0, 5000);
}

export async function worktreeChanges(root: string): Promise<string> {
  const result = await gitWithoutFilters(root, ['status', '--short', '--untracked-files=normal']);
  return result.stdout.trim();
}

export async function worktreeDiff(root: string): Promise<string> {
  const changed = await gitWithoutFilters(root, ['diff', '--name-only', '--no-ext-diff', '--no-textconv', '-z', '--']);
  const paths = changed.stdout.split('\0').filter((name) => {
    try { safePath(name); return true; } catch { return false; }
  });
  for (const path of paths) {
    try {
      const target = await worktreePath(root, path, false);
      if ((await lstat(target)).nlink > 1) throw new Error('Revue d’un fichier avec plusieurs liens physiques refusée.');
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
  const batches: string[][] = [];
  let batch: string[] = [];
  let length = 0;
  for (const path of paths) {
    const literal = `:(literal)${path}`;
    if (batch.length && (batch.length >= 20 || length + literal.length > 8000)) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(literal);
    length += literal.length + 1;
  }
  if (batch.length) batches.push(batch);
  let diff = '';
  for (const paths of batches) {
    const result = await gitWithoutFilters(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--', ...paths]);
    diff += result.stdout;
  }
  return diff;
}

/** Emplacement d'un clone : dossier partagé des dépôts, ou chemin vérifié mémorisé pour ce dépôt. */
export type CloneLocation = string | { clonePath: string };

export function locateClone(location: CloneLocation, repository: Repository): Promise<ImplementationRepository> {
  return typeof location === 'string' ? inspectImplementationRepository(location, repository) : inspectLocalClone(location.clonePath, repository);
}

const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._/-]{1,200}(?<![./])$/;

/** Branche par défaut du remote (origin/HEAD), à défaut origin/main ou origin/master. */
export async function defaultBaseBranch(repository: ImplementationRepository): Promise<string> {
  const head = await git(repository.path, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], false);
  const name = head.stdout.trim();
  if (head.exitCode === 0 && /^origin\//.test(name) && BRANCH_NAME.test(name.slice('origin/'.length))) return name;
  for (const candidate of ['origin/main', 'origin/master']) {
    const found = await git(repository.path, ['rev-parse', '--verify', '--quiet', `refs/remotes/${candidate}^{commit}`], false);
    if (found.exitCode === 0) return candidate;
  }
  return 'HEAD';
}

/** Branches distantes connues localement (origin/…), pour le choix de la base d'un correctif. */
export async function listBaseBranches(repository: ImplementationRepository): Promise<string[]> {
  const result = await git(repository.path, ['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', 'refs/remotes/origin'], false);
  if (result.exitCode !== 0) return [];
  return result.stdout.split(/\r?\n/).map((line) => line.trim())
    .filter((name) => name.startsWith('origin/') && name !== 'origin/HEAD' && name !== 'origin' && BRANCH_NAME.test(name.slice('origin/'.length)))
    .slice(0, 200);
}

/**
 * Met à jour la branche de base depuis origin (fetch ciblé, sans tags) et
 * renvoie la référence à utiliser. Sans réseau, la référence locale connue est
 * utilisée et l'écart est signalé. Seules les références de suivi distantes
 * sont mises à jour : aucune branche locale ni fichier du clone n'est modifié.
 */
export async function refreshBaseBranch(repository: ImplementationRepository, branch: string): Promise<{ ref: string; fetched: boolean; warning?: string }> {
  const value = branch.trim();
  if (value === 'HEAD') return { ref: 'HEAD', fetched: false, warning: 'Base HEAD du clone local : non mise à jour depuis origin.' };
  const name = value.startsWith('origin/') ? value.slice('origin/'.length) : value;
  if (!BRANCH_NAME.test(name)) throw new Error('Branche invalide : utilise un nom comme main ou origin/release/2026.');
  const remote = `origin/${name}`;
  try {
    await execa('git', ['-c', 'core.fsmonitor=false', 'fetch', '--no-tags', '--no-recurse-submodules', '--quiet', 'origin',
      `+refs/heads/${name}:refs/remotes/origin/${name}`], {
      cwd: repository.path, timeout: 90_000, maxBuffer: 2_000_000,
      env: { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    });
    return { ref: remote, fetched: true };
  } catch (error) {
    for (const ref of [remote, name]) {
      try {
        await resolveImplementationRevision(repository, ref);
        return { ref, fetched: false, warning: `Mise à jour de ${remote} impossible (${message(error).split(/\r?\n/)[0]}) : la version locale de ${ref} est utilisée.` };
      } catch { /* référence suivante */ }
    }
    throw new Error(`Branche ${name} introuvable sur origin et en local : ${message(error).split(/\r?\n/)[0]}`);
  }
}

export async function createImplementationWorktree(
  workspaceRoot: CloneLocation, repository: Repository, expectedHead: string, workItemId: number,
  worktreesRoot = join(homedir(), '.nexus-fondftq', 'implementation-worktrees'),
  baseBranch = 'HEAD', branchPrefix: 'nexus' | 'bugfix' = 'nexus',
): Promise<{ path: string; branch: string }> {
  const checked = await locateClone(workspaceRoot, repository);
  if (await resolveImplementationRevision(checked, baseBranch) !== expectedHead) throw new Error('La révision du dépôt a changé depuis l’analyse. Relance la préparation.');
  await mkdir(worktreesRoot, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(worktreesRoot, `${workItemId}-`));
  const hooks = join(directory, 'empty-hooks');
  await mkdir(hooks);
  const path = join(directory, 'worktree');
  const branch = `${branchPrefix}/${workItemId}-${randomUUID().slice(0, 8)}`;
  try {
    await gitWithoutFilters(checked.path, ['-c', `core.hooksPath=${hooks}`, 'worktree', 'add', '-b', branch, path, expectedHead]);
  } catch (error) {
    throw new Error(`Création du worktree impossible : ${message(error)}. Vérifie le dossier ${directory} avant de le supprimer.`);
  }
  return { path, branch };
}

async function worktreePath(root: string, filename: string, createParents: boolean): Promise<string> {
  const parts = safePath(filename).split('/');
  const canonicalRoot = await realpath(root);
  let directory = canonicalRoot;
  for (const part of parts.slice(0, -1)) {
    const next = join(directory, part);
    if (createParents) await mkdir(next, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const stat = await lstat(next);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Les liens et dossiers non ordinaires sont interdits.');
    directory = next;
  }
  const target = join(directory, parts.at(-1)!);
  const rel = relative(canonicalRoot, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Chemin hors du worktree.');
  try {
    const stat = await lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Les liens et fichiers non ordinaires sont interdits.');
    const actual = await realpath(target);
    safePath(relative(canonicalRoot, actual));
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  return target;
}

export async function readWorktreeFile(root: string, filename: string): Promise<string> {
  const path = await worktreePath(root, filename, false);
  if ((await lstat(path)).nlink > 1) throw new Error('Lecture d’un fichier avec plusieurs liens physiques refusée.');
  const data = await readFile(path);
  if (data.length > MAX_FILE_BYTES || data.includes(0)) throw new Error('Fichier binaire ou trop volumineux.');
  return data.toString('utf8');
}

export async function writeWorktreeFile(root: string, filename: string, content: string): Promise<void> {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES || content.includes('\0')) throw new Error('Contenu binaire ou trop volumineux.');
  const target = await worktreePath(root, filename, true);
  let mode = 0o666;
  try { mode = (await lstat(target)).mode & 0o777; }
  catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error; }
  const temporary = join(dirname(target), `.nexus-edit-${randomUUID()}.tmp`);
  let failure: unknown;
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode });
    await rename(temporary, target);
  } catch (error) { failure = error; }
  try { await unlink(temporary); }
  catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      throw new Error(`Impossible de nettoyer le fichier temporaire : ${message(error)}${failure ? ` ; écriture : ${message(failure)}` : ''}`);
    }
  }
  if (failure) throw failure;
}

export async function deleteWorktreeFile(root: string, filename: string): Promise<void> {
  await unlink(await worktreePath(root, filename, false));
}
