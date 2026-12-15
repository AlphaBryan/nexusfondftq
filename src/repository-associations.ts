import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { groupWorkItems, isInMyCourt, isTestableByAnalyst } from '../public/work-items.js';
import { analysisText, htmlInfo } from './azure-analysis.js';
import { AZURE_ORGANIZATION, createAzureClient } from './azure-client.js';
import { stripAzureOrganizationPath } from './config.js';
import type { AzureDashboard, getAzurePullRequestHistory } from './azure-devops.js';

type ScopedItem = ReturnType<typeof groupWorkItems>[number]['item'];
type History = Awaited<ReturnType<typeof getAzurePullRequestHistory>>;
const BATCH_SIZE = 6;
const DESCRIPTION_LIMIT = 4000;
const REFRESH_INTERVAL = 10 * 60_000;
const DESCRIPTION_FIELDS = [
  'System.Description', 'Custom.Besoindaffaires', 'Microsoft.VSTS.TCM.ReproSteps',
  'Microsoft.VSTS.Common.AcceptanceCriteria', 'AgileFonds.Notes',
];
const repositorySchema = z.object({ id: z.string(), name: z.string(), project: z.string(), url: z.string().url() });
export type Repository = z.infer<typeof repositorySchema>;
const matchSchema = z.object({
  repository: repositorySchema,
  source: z.enum(['pr', 'description', 'title', 'copilot', 'user']),
  reason: z.string(),
});
export type RepositoryMatch = z.infer<typeof matchSchema>;
const associationSchema = z.object({
  matches: z.array(matchSchema),
  reason: z.string(),
  // Validation humaine : `matches` devient la liste retenue par l'utilisateur
  // (vide = aucun des dépôts suggérés) et `suggestions` garde la proposition
  // automatique pour pouvoir annuler.
  confirmed: z.boolean().optional(),
  accepted: z.boolean().optional(),
  suggestions: z.array(matchSchema).optional(),
});
type Association = z.infer<typeof associationSchema>;
const confirmationSchema = z.object({ repositories: z.array(repositorySchema), confirmedAt: z.string() }).strict();

export interface RepositoryContext {
  repositories: Repository[];
  items: Array<{ id: number; title: string; project: string; text: string; explicitRepositoryIds: string[]; inaccessibleLinkedRepository?: boolean }>;
  examples: Array<{ workItemId: number; title: string; repositoryId: string; pullRequestId: number }>;
  warnings: string[];
}

export interface RepositoryAssociationState {
  status: 'idle' | 'running' | 'completed' | 'failed';
  total: number;
  processed: number;
  copilotCalls: number;
  cacheHits: number;
  items: Record<string, Association>;
  warnings: string[];
  error?: string;
}

export function repositoryScope(dashboard: AzureDashboard): ScopedItem[] {
  return groupWorkItems(dashboard.workItems, dashboard.contextParents)
    .map(({ item }) => item)
    .filter((item) => item.url && (isInMyCourt(item) || isTestableByAnalyst(item)))
    .sort((a, b) => Number(isInMyCourt(b)) - Number(isInMyCourt(a)));
}

async function mapLimited<T, R>(values: T[], operation: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(values.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      results[index] = await operation(values[index]!);
    }
  }));
  return results;
}

export async function loadRepositoryContext(
  items: ScopedItem[], history: History, signal: AbortSignal,
  request: typeof fetch = fetch, authorizationProvider?: () => Promise<string>,
): Promise<RepositoryContext> {
  const { call } = await createAzureClient(authorizationProvider, (input, init) => request(input, {
    ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
  }));
  const projects = [...new Set([...items.map((item) => item.project), ...history.pullRequests.map((pr) => pr.project)])];
  const warnings = history.errors.map((error) => `${error.project} : ${error.message}`);
  const loadProjectRepositories = async (project: string) => {
    const result = await call(`/${encodeURIComponent(project)}/_apis/git/repositories?api-version=7.1`,
      z.object({ value: z.array(z.object({
        id: z.string(), name: z.string(), isDisabled: z.boolean().optional(),
        project: z.object({ name: z.string() }).optional(),
      })) }));
    return result.data.value.filter((repo) => !repo.isDisabled).map((repo) => ({
      id: repo.id, name: repo.name, project: repo.project?.name ?? project,
      url: `${AZURE_ORGANIZATION}/${encodeURIComponent(repo.project?.name ?? project)}/_git/${encodeURIComponent(repo.id)}`,
    }));
  };
  const repositories = (await mapLimited(projects, loadProjectRepositories)).flat();
  const links = await mapLimited(history.pullRequests, async (pr) => {
    const url = new URL(pr.url);
    const organization = new URL(AZURE_ORGANIZATION);
    const organizationPath = stripAzureOrganizationPath(url.pathname);
    const path = organizationPath?.match(/^\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)\/?$/i);
    if (url.origin !== organization.origin || url.username || url.password || !path || Number(path[3]) !== pr.id) {
      throw new Error('Adresse de PR Azure invalide dans l’historique.');
    }
    const repositoryId = decodeURIComponent(path[2]!);
    const result = await call(
      `/${encodeURIComponent(decodeURIComponent(path[1]!))}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${pr.id}/workitems?api-version=7.1`,
      z.object({ value: z.array(z.object({ id: z.coerce.number().int().positive() })) }),
    );
    return { repositoryId, pullRequestId: pr.id, ids: result.data.value.map((item) => item.id) };
  });
  const ids = [...new Set([...items.map((item) => item.id), ...links.flatMap((link) => link.ids)])];
  const details = new Map<number, { title: string; html: string }>();
  const artifacts: Array<{ workItemId: number; projectId: string; repositoryId: string; pullRequestId: number }> = [];
  const artifactSchema = z.tuple([z.guid(), z.guid(), z.coerce.number().int().positive()]);
  for (let offset = 0; offset < ids.length; offset += 200) {
    signal.throwIfAborted();
    const result = await call('/_apis/wit/workitemsbatch?api-version=7.1',
      z.object({ value: z.array(z.object({
        id: z.number(), fields: z.record(z.string(), z.unknown()),
        relations: z.array(z.object({ rel: z.string(), url: z.string() })).default([]),
      })) }),
      { ids: ids.slice(offset, offset + 200), '$expand': 'Relations', errorPolicy: 'Omit' });
    for (const item of result.data.value) {
      const title = item.fields['System.Title'];
      if (typeof title !== 'string') throw new Error(`Titre Azure manquant pour l’élément ${item.id}.`);
      details.set(item.id, {
        title,
        html: DESCRIPTION_FIELDS.map((field) => item.fields[field]).filter((value): value is string => typeof value === 'string').join('\n'),
      });
      if (items.some((scoped) => scoped.id === item.id)) {
        for (const relation of item.relations) {
          const match = relation.rel === 'ArtifactLink' && relation.url.match(/^vstfs:\/\/\/Git\/PullRequestId\/(.+)$/i);
          if (!match) continue;
          let decoded: string;
          try { decoded = decodeURIComponent(match[1]!); }
          catch { warnings.push(`Élément ${item.id} : lien PR Azure mal encodé.`); continue; }
          const parsed = artifactSchema.safeParse(decoded.split('/'));
          if (!parsed.success) { warnings.push(`Élément ${item.id} : lien PR Azure invalide.`); continue; }
          const [projectId, repositoryId, pullRequestId] = parsed.data;
          artifacts.push({ workItemId: item.id, projectId: projectId.toLowerCase(), repositoryId: repositoryId.toLowerCase(), pullRequestId });
        }
      }
    }
  }
  const missingProjects = [...new Set(artifacts.filter((link) => !repositories.some((repo) => repo.id === link.repositoryId)).map((link) => link.projectId))];
  const additional = (await mapLimited(missingProjects, loadProjectRepositories)).flat();
  const knownIds = new Set(repositories.map((repo) => repo.id));
  for (const repo of additional) {
    if (!knownIds.has(repo.id)) { repositories.push(repo); knownIds.add(repo.id); }
  }
  const scoped = items.map((item) => {
    const detail = details.get(item.id);
    if (!detail) throw new Error(`Impossible de lire les champs de l’élément ${item.id}. Vérifie les permissions Azure.`);
    const text = analysisText(detail.html);
    const urls = htmlInfo(detail.html, AZURE_ORGANIZATION).links.map(({ url }) => url);
    const references = urls.flatMap((value) => {
      const url = new URL(value);
      const organization = new URL(AZURE_ORGANIZATION);
      const configuredPath = url.origin === organization.origin ? stripAzureOrganizationPath(url.pathname) : undefined;
      const account = organization.hostname === 'dev.azure.com'
        ? organization.pathname.split('/').filter(Boolean)[0]
        : organization.hostname.slice(0, -'.visualstudio.com'.length);
      const segments = url.pathname.split('/').filter(Boolean);
      const devAzurePath = url.origin === 'https://dev.azure.com'
        && segments[0]?.toLowerCase() === account?.toLowerCase()
        ? `/${segments.slice(1).join('/')}` : undefined;
      const path = configuredPath ?? devAzurePath ?? '';
      const match = path.match(/^\/([^/]+)\/_git\/([^/]+)(?:\/|$)/i);
      if (!match) return [];
      try { return [{ project: decodeURIComponent(match[1]!).toLowerCase(), repository: decodeURIComponent(match[2]!).toLowerCase() }]; }
      catch { warnings.push(`Élément ${item.id} : lien de dépôt mal encodé.`); return []; }
    });
    const explicitRepositoryIds = repositories.filter((repo) => (
      references.some((reference) => reference.repository === repo.id.toLowerCase()
        || (reference.repository === repo.name.toLowerCase() && reference.project === repo.project.toLowerCase()))
      || (repo.name.length >= 12 && repo.name.includes('-')
        && new RegExp(`(^|[^\\p{L}\\p{N}_-])${repo.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}_-])`, 'iu').test(text))
    )).map((repo) => repo.id);
    return {
      id: item.id, title: detail.title, project: item.project, text, explicitRepositoryIds,
      inaccessibleLinkedRepository: artifacts.some((link) => link.workItemId === item.id && !repositories.some((repo) => repo.id === link.repositoryId)),
    };
  });
  const examples = [...links, ...artifacts.map((link) => ({ ...link, ids: [link.workItemId] }))].flatMap((link) => link.ids.flatMap((id) => {
    const detail = details.get(id);
    if (!detail) { warnings.push(`Élément ${id} lié à la PR !${link.pullRequestId} inaccessible.`); return []; }
    if (!repositories.some((repo) => repo.id === link.repositoryId)) {
      warnings.push(`Dépôt de la PR !${link.pullRequestId} inaccessible.`); return [];
    }
    return [{ workItemId: id, title: detail.title, repositoryId: link.repositoryId, pullRequestId: link.pullRequestId }];
  }));
  return {
    repositories, items: scoped,
    examples: [...new Map(examples.map((example) => [`${example.workItemId}:${example.repositoryId}:${example.pullRequestId}`, example])).values()],
    warnings: [...new Set(warnings)],
  };
}

const stopWords = new Set(['de', 'du', 'des', 'le', 'la', 'les', 'un', 'une', 'et', 'en', 'au', 'aux', 'a', 'pour', 'par',
  'sur', 'dans', 'gestion', 'modifier', 'ajouter', 'creer', 'corriger', 'ms', 'fa', 'af', 'az', 'oe', 'ti', 'test', 'tests']);
function words(value: string): Set<string> {
  return new Set(value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !stopWords.has(word)).map((word) => word.length > 4 ? word.replace(/s$/, '') : word));
}
function overlap(a: Set<string>, b: Set<string>): number {
  return b.size ? [...b].filter((word) => a.has(word)).length / b.size : 0;
}
function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

export const REPOSITORY_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          workItemId: { type: 'integer' },
          repositoryIds: { type: 'array', items: { type: 'string' } },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reason: { type: 'string' },
        },
        required: ['workItemId', 'repositoryIds', 'confidence', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

const responseSchema = z.object({ items: z.array(z.object({
  workItemId: z.number().int().positive(),
  repositoryIds: z.array(z.string()).max(3),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().trim().min(1).max(600),
}).strict()) }).strict();
const cacheSchema = z.object({ fingerprint: z.string(), association: associationSchema });

export class RepositoryAssociations {
  private state: RepositoryAssociationState = { status: 'idle', total: 0, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [] };
  private controller: AbortController | null = null;
  private done: Promise<void> = Promise.resolve();
  private key = '';
  private account: string | undefined;
  private loadedAt = 0;
  private stopped = false;
  private detectionEnabled = true;

  constructor(
    private readonly suggest: (prompt: string, signal: AbortSignal) => Promise<string>,
    private readonly options: {
      loadContext?: typeof loadRepositoryContext;
      cacheDirectory?: string;
      now?: () => number;
    } = {},
  ) {}

  get(): RepositoryAssociationState {
    const state = structuredClone(this.state);
    for (const association of Object.values(state.items)) {
      association.accepted = association.confirmed === true || (this.detectionEnabled && association.matches.length > 0);
    }
    return state;
  }

  /** Dépôts retenus pour une tâche (validés par l'utilisateur ou suggérés), ou null si inconnue. */
  repositoriesFor(workItemId: number): { repositories: Repository[]; confirmed: boolean; accepted?: boolean } | null {
    const association = this.state.items[workItemId];
    if (!association) return null;
    return {
      repositories: association.matches.map((match) => structuredClone(match.repository)),
      confirmed: association.confirmed === true,
      accepted: association.confirmed === true || (this.detectionEnabled && association.matches.length > 0),
    };
  }

  /**
   * Enregistre la validation humaine des dépôts d'une tâche : `repositoryIds`
   * doit être un sous-ensemble des dépôts proposés (liste vide = aucun ne
   * convient) ; `null` annule la validation et restaure la proposition.
   */
  async confirm(workItemId: number, repositoryIds: string[] | null): Promise<RepositoryAssociationState> {
    if (this.stopped) throw new Error('Le service d’association est arrêté.');
    const association = this.state.items[workItemId];
    if (!association || !this.account) throw new Error('Association inconnue pour cet élément. Actualise les dépôts puis réessaie.');
    const suggestions = association.suggestions ?? association.matches;
    const path = this.confirmationPath(this.directory(this.account), workItemId);
    if (repositoryIds === null) {
      await rm(path, { force: true });
      this.state.items[workItemId] = { matches: suggestions, reason: association.reason };
      return this.get();
    }
    if (new Set(repositoryIds).size !== repositoryIds.length) throw new Error('Dépôt en double dans la validation.');
    const repositories = repositoryIds.map((id) => suggestions.find((match) => match.repository.id === id)?.repository);
    if (repositories.some((repository) => !repository)) throw new Error('Seuls les dépôts proposés pour cette tâche peuvent être validés.');
    await mkdir(join(this.directory(this.account), 'confirmed'), { recursive: true, mode: 0o700 });
    const temporary = `${path}-${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ repositories, confirmedAt: new Date(this.options.now?.() ?? Date.now()).toISOString() }), { mode: 0o600 });
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
    this.state.items[workItemId] = await this.withConfirmation(this.directory(this.account), workItemId, { matches: suggestions, reason: association.reason });
    return this.get();
  }

  private directory(account: string): string {
    return join(this.options.cacheDirectory ?? join(homedir(), '.nexus-fondftq', 'repository-associations'), digest(account));
  }

  private confirmationPath(directory: string, id: number): string {
    return join(directory, 'confirmed', `${id}.json`);
  }

  private async withConfirmation(directory: string, id: number, association: Association): Promise<Association> {
    let text: string;
    try { text = await readFile(this.confirmationPath(directory, id), 'utf8'); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return association;
      throw error;
    }
    let json: unknown;
    try { json = JSON.parse(text); }
    catch { return association; }
    const result = confirmationSchema.safeParse(json);
    if (!result.success) return association;
    return {
      matches: result.data.repositories.map((repository) => ({ repository, source: 'user' as const, reason: 'Dépôt validé manuellement.' })),
      reason: association.reason, confirmed: true, suggestions: association.matches,
    };
  }

  start(dashboard: AzureDashboard, history: () => Promise<History>, retry = false, detectionEnabled = true): RepositoryAssociationState {
    if (this.stopped) throw new Error('Le service d’association est arrêté.');
    this.detectionEnabled = detectionEnabled;
    const items = repositoryScope(dashboard);
    const key = digest({ account: dashboard.accountKey, items, prs: dashboard.pullRequests.map((pr) => pr.id), detectionEnabled });
    const now = this.options.now?.() ?? Date.now();
    if (key === this.key && (this.state.status === 'running' || (!retry && now - this.loadedAt < REFRESH_INTERVAL))) return this.get();
    const previous = this.done;
    this.controller?.abort(new Error('Le contexte Azure a changé.'));
    const controller = new AbortController();
    this.controller = controller;
    this.key = key;
    const state: RepositoryAssociationState = { status: 'running', total: items.length, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [] };
    // Les dépôts déjà connus restent affichés pendant la nouvelle recherche, qui les remplace au fur et à mesure.
    if (this.account === dashboard.accountKey) {
      for (const item of items) if (this.state.items[item.id]) state.items[item.id] = structuredClone(this.state.items[item.id]!);
    }
    this.account = dashboard.accountKey;
    this.loadedAt = now;
    this.state = state;
    this.done = previous.then(() => this.run(dashboard.accountKey, items, history, state, controller.signal, detectionEnabled));
    return this.get();
  }

  async clear(): Promise<void> {
    this.controller?.abort(new Error('La connexion Azure DevOps a changé.'));
    await this.done;
    this.key = '';
    this.account = undefined;
    this.state = { status: 'idle', total: 0, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [] };
  }

  async stop(): Promise<void> { this.stopped = true; await this.clear(); }

  private async readCache(directory: string, id: number, fingerprint: string): Promise<Association | null> {
    let text: string;
    try { text = await readFile(join(directory, `${id}.json`), 'utf8'); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    }
    let json: unknown;
    try { json = JSON.parse(text); }
    catch (error) {
      throw new Error(`Cache d’association illisible pour l’élément ${id}. Supprime uniquement ${join(directory, `${id}.json`)} pour réessayer.`, { cause: error });
    }
    const result = cacheSchema.safeParse(json);
    if (!result.success) throw new Error(`Cache d’association invalide pour l’élément ${id}.`);
    return result.data.fingerprint === fingerprint ? result.data.association : null;
  }

  private async saveCache(directory: string, id: number, fingerprint: string, association: Association): Promise<void> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `${id}-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify({ fingerprint, association }), { mode: 0o600 });
      await rename(temporary, join(directory, `${id}.json`));
    } finally { await rm(temporary, { force: true }); }
  }

  private knownPath(directory: string): string { return join(directory, 'known.json'); }

  /** Dernières associations connues, pour les montrer dès le démarrage avant la nouvelle recherche. */
  private async readKnown(directory: string): Promise<Record<string, Association>> {
    try {
      const result = z.record(z.string(), associationSchema).safeParse(JSON.parse(await readFile(this.knownPath(directory), 'utf8')));
      return result.success ? result.data : {};
    } catch { return {}; }
  }

  private async saveKnown(directory: string, items: Record<string, Association>): Promise<void> {
    const known = { ...(await this.readKnown(directory)), ...items };
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `known-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(known), { mode: 0o600 });
      await rename(temporary, this.knownPath(directory));
    } finally { await rm(temporary, { force: true }); }
  }

  private async run(account: string | undefined, items: ScopedItem[], history: () => Promise<History>, state: RepositoryAssociationState, signal: AbortSignal, detectionEnabled: boolean): Promise<void> {
    try {
      signal.throwIfAborted();
      if (!items.length) { state.status = 'completed'; return; }
      if (!account) throw new Error('Identité Azure indisponible. Actualise les éléments de travail.');
      const directory = this.directory(account);
      const known = await this.readKnown(directory);
      for (const scoped of items) {
        const previous = known[scoped.id];
        if (previous || state.items[scoped.id] || !detectionEnabled) {
          // La validation peut avoir changé depuis l'écriture : on repart de la proposition automatique.
          const current = state.items[scoped.id] ?? previous;
          const base = current?.confirmed
            ? { matches: current.suggestions ?? [], reason: current.reason }
            : current ?? { matches: [], reason: 'Détection automatique désactivée.' };
          state.items[scoped.id] = await this.withConfirmation(directory, scoped.id, base);
        }
      }
      signal.throwIfAborted();
      if (!detectionEnabled) {
        state.processed = items.length;
        state.status = 'completed';
        return;
      }
      const context = await (this.options.loadContext ?? loadRepositoryContext)(items, await history(), signal);
      signal.throwIfAborted();
      state.warnings = context.warnings;
      const queue: Array<{ item: RepositoryContext['items'][number]; candidates: Repository[]; examples: RepositoryContext['examples']; fingerprint: string }> = [];
      for (const scoped of items) {
        signal.throwIfAborted();
        const item = context.items.find((item) => item.id === scoped.id);
        if (!item) throw new Error(`Contexte absent pour l’élément ${scoped.id}.`);
        const repositories = context.repositories;
        const direct = context.examples.filter((example) => example.workItemId === item.id);
        const matches = repositories.flatMap<RepositoryMatch>((repo) => {
          const prs = direct.filter((example) => example.repositoryId === repo.id);
          if (prs.length) return [{ repository: repo, source: 'pr' as const, reason: `Lié aux PR ${prs.map((pr) => `!${pr.pullRequestId}`).join(', ')}.` }];
          if (item.explicitRepositoryIds.includes(repo.id)) return [{ repository: repo, source: 'description' as const, reason: 'Dépôt cité explicitement dans les champs de la tâche.' }];
          return [];
        });
        if (matches.length || item.inaccessibleLinkedRepository) {
          state.items[item.id] = await this.withConfirmation(directory, item.id, { matches, reason: item.inaccessibleLinkedRepository ? 'Un dépôt lié à cette tâche est inaccessible.' : '' });
          state.processed++;
          continue;
        }
        const titleWords = words(item.title);
        const textWords = words(item.text);
        const ranked = repositories.map((repo) => {
          const terms = words(repo.name);
          const examples = context.examples.filter((example) => example.repositoryId === repo.id);
          const score = Math.max(overlap(titleWords, terms), ...examples.map((example) => overlap(titleWords, words(example.title)))) + overlap(textWords, terms) * 0.15;
          return { repo, score, terms };
        }).filter(({ score, terms }) => score > 0 && (terms.size >= 2 || [...terms].some((word) => word.length >= 6)))
          .sort((a, b) => b.score - a.score || a.repo.id.localeCompare(b.repo.id));
        const candidates = ranked.slice(0, 8).map(({ repo }) => repo);
        const examples = [...new Map(context.examples.filter((example) => candidates.some((repo) => repo.id === example.repositoryId))
          .map((example) => [`${example.workItemId}:${example.repositoryId}`, example])).values()]
          .sort((a, b) => a.workItemId - b.workItemId || a.repositoryId.localeCompare(b.repositoryId));
        const fingerprint = digest({
          version: 1, title: item.title, project: item.project, text: item.text,
          candidates, examples: examples.map(({ workItemId, title, repositoryId }) => ({ workItemId, title, repositoryId })),
        });
        const cached = await this.readCache(directory, item.id, fingerprint);
        if (cached) {
          state.items[item.id] = await this.withConfirmation(directory, item.id, cached);
          state.cacheHits++;
          state.processed++;
        } else {
          const top = ranked[0];
          const prefix = item.title.match(/^\s*\[([^\]]+)\]/)?.[1]?.toLowerCase();
          const compatible = !prefix || (prefix === 'ms' ? !top?.repo.name.toLowerCase().startsWith('az-')
            : prefix === 'la' ? top?.repo.name.toLowerCase().startsWith('az-la-')
            : prefix === 'fa' ? top?.repo.name.toLowerCase().startsWith('az-af-') : false);
          if (!candidates.length || (top && top.terms.size >= 2 && compatible && top.score >= 1 && top.score - (ranked[1]?.score ?? 0) >= 0.3)) {
            const association: Association = top && candidates.length ? {
              matches: [{ repository: top.repo, source: 'title', reason: 'Correspondance nette entre le domaine du titre et le nom du dépôt.' }], reason: '',
            } : { matches: [], reason: 'Aucun dépôt candidat suffisamment identifiable dans ce projet.' };
            await this.saveCache(directory, item.id, fingerprint, association);
            state.items[item.id] = await this.withConfirmation(directory, item.id, association);
            state.processed++;
          } else queue.push({ item, candidates, examples, fingerprint });
        }
      }
      for (const inCourt of [true, false]) {
        const scopedQueue = queue.filter(({ item }) => isInMyCourt(items.find((scoped) => scoped.id === item.id)!) === inCourt);
        for (let offset = 0; offset < scopedQueue.length; offset += BATCH_SIZE) {
          signal.throwIfAborted();
          const batch = scopedQueue.slice(offset, offset + BATCH_SIZE);
          const documents = batch.map(({ item, candidates, examples }) => ({
            workItemId: item.id, title: item.title,
            description: item.text.slice(0, DESCRIPTION_LIMIT),
            descriptionTruncated: item.text.length > DESCRIPTION_LIMIT,
            candidates: candidates.map(({ id, name }) => ({ id, name })),
            examples: examples.slice(0, 12),
          }));
          for (const document of documents) if (document.descriptionTruncated) state.warnings.push(`Élément ${document.workItemId} : seuls les ${DESCRIPTION_LIMIT} premiers caractères descriptifs sont transmis à Copilot.`);
          state.copilotCalls++;
          const output = await this.suggest(JSON.stringify(documents), signal);
          signal.throwIfAborted();
          let json: unknown;
          try { json = JSON.parse(output.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/, '$1')); }
          catch (error) {
            throw new Error('Réponse Copilot invalide : format JSON attendu. Les résultats déjà obtenus sont conservés ; réessaie l’association.', { cause: error });
          }
          const result = responseSchema.safeParse(json);
          if (!result.success || result.data.items.length !== batch.length
            || new Set(result.data.items.map((item) => item.workItemId)).size !== batch.length
            || result.data.items.some((item) => !batch.some((entry) => entry.item.id === item.workItemId
              && item.repositoryIds.every((id) => entry.candidates.some((repo) => repo.id === id)))
              || new Set(item.repositoryIds).size !== item.repositoryIds.length)) {
            throw new Error('Réponse Copilot invalide : seuls les éléments et dépôts candidats fournis sont acceptés.');
          }
          for (const entry of batch) {
            const suggestion = result.data.items.find((item) => item.workItemId === entry.item.id)!;
            const association: Association = {
              matches: suggestion.confidence === 'low' ? [] : entry.candidates.filter((repo) => suggestion.repositoryIds.includes(repo.id))
                .map((repository) => ({ repository, source: 'copilot', reason: suggestion.reason })),
              reason: suggestion.reason,
            };
            await this.saveCache(directory, entry.item.id, entry.fingerprint, association);
            state.items[entry.item.id] = await this.withConfirmation(directory, entry.item.id, association);
            state.processed++;
          }
        }
      }
      signal.throwIfAborted();
      await this.saveKnown(directory, state.items);
      state.status = 'completed';
    } catch (error) {
      state.status = 'failed';
      state.error = signal.aborted ? 'Association interrompue : le contexte ou la connexion a changé.' : errorMessage(error);
    }
  }
}
