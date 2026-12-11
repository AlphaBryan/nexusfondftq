import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { inspectImplementationRepository, inspectLocalClone, type ImplementationRepository } from './implementation-repository.js';
import { FOND_WORKSPACE_ROOT } from './paths.js';
import type { Repository } from './repository-associations.js';

const fileSchema = z.object({
  version: z.literal(1),
  paths: z.record(z.string(), z.object({ path: z.string().min(1), name: z.string(), project: z.string(), verifiedAt: z.string() }).strict()),
}).strict();
type StoredPaths = z.infer<typeof fileSchema>['paths'];

export type CloneResolution =
  | { status: 'found'; repository: Repository; clone: ImplementationRepository; source: 'saved' | 'workspace' }
  | { status: 'missing'; repository: Repository; reason: string; previousPath?: string };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Chemins des clones locaux mémorisés par dépôt Azure DevOps. Un chemin n'est
 * retenu qu'après vérification de son remote ; s'il devient invalide il est
 * oublié pour que l'utilisateur soit invité à en fournir un nouveau.
 */
export class LocalClones {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file = join(homedir(), '.nexus-fondftq', 'repository-paths.json'),
    private readonly workspaceRoot = FOND_WORKSPACE_ROOT,
  ) {}

  async resolve(repository: Repository): Promise<CloneResolution> {
    const saved = (await this.read())[repository.id];
    if (saved) {
      try {
        const clone = await inspectLocalClone(saved.path, repository);
        return { status: 'found', repository, clone, source: 'saved' };
      } catch (error) {
        await this.update((paths) => { if (paths[repository.id]?.path === saved.path) delete paths[repository.id]; });
        return {
          status: 'missing', repository, previousPath: saved.path,
          reason: `Le chemin mémorisé ${saved.path} n’est plus valide : ${message(error)} Indique le chemin actuel du clone.`,
        };
      }
    }
    try {
      const clone = await inspectImplementationRepository(this.workspaceRoot, repository);
      await this.store(repository, clone.path);
      return { status: 'found', repository, clone, source: 'workspace' };
    } catch (error) {
      return {
        status: 'missing', repository,
        reason: `Clone introuvable dans ${this.workspaceRoot} (${message(error)}). Indique le chemin du clone local de ${repository.name}.`,
      };
    }
  }

  async remember(repository: Repository, location: string): Promise<CloneResolution & { status: 'found' }> {
    const clone = await inspectLocalClone(location.trim(), repository);
    await this.store(repository, clone.path);
    return { status: 'found', repository, clone, source: 'saved' };
  }

  private async store(repository: Repository, path: string): Promise<void> {
    await this.update((paths) => {
      paths[repository.id] = { path, name: repository.name, project: repository.project, verifiedAt: new Date().toISOString() };
    });
  }

  private async read(): Promise<StoredPaths> {
    let text: string;
    try { text = await readFile(this.file, 'utf8'); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return {};
      throw error;
    }
    try { return fileSchema.parse(JSON.parse(text) as unknown).paths; }
    catch { return {}; }
  }

  private update(change: (paths: StoredPaths) => void): Promise<void> {
    const task = this.queue.then(async () => {
      const paths = await this.read();
      change(paths);
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}-${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, paths }), { mode: 0o600 });
        await rename(temporary, this.file);
      } finally { await rm(temporary, { force: true }); }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }
}
