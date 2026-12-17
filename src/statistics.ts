import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { detectWorkload } from '../public/work-items.js';
import { azureConnection } from './azure-connection.js';
import { createAzureClient } from './azure-client.js';
import { loadScope } from './azure-devops.js';

/** Fenêtre d'historique conservée et analysée. */
const HISTORY_DAYS = 365;
/** Au-delà, une visite déclenche une synchronisation incrémentale en arrière-plan. */
const STALE_AFTER = 6 * 60 * 60_000;
/** Chevauchement des synchronisations incrémentales, pour ne rien rater autour de la dernière date. */
const OVERLAP_DAYS = 2;
/** Une PR reste rarement ouverte plus longtemps : on relit celles créées sur cette période pour capter leur fusion. */
const PR_REFRESH_DAYS = 60;
const PROJECT_CONCURRENCY = 4;
const PAGE_SIZE = 100;
const DAY = 86_400_000;

export const WORKLOADS = ['logic-app', 'azure-function', 'microservice', 'other'] as const;
export type StatWorkload = typeof WORKLOADS[number];

const workItemSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  type: z.string(),
  state: z.string(),
  project: z.string(),
  changedDate: z.string(),
  closedDate: z.string().nullable(),
  parentId: z.number().int().positive().nullable(),
  completedWork: z.number().finite().nonnegative().nullable(),
});
const pullRequestSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  repository: z.string(),
  project: z.string(),
  status: z.enum(['active', 'completed', 'abandoned']),
  creationDate: z.string(),
  closedDate: z.string().nullable(),
});
const reviewSchema = pullRequestSchema.extend({ vote: z.number().int() });
const storeSchema = z.object({
  version: z.literal(1),
  syncedAt: z.string(),
  workItems: z.record(z.string(), workItemSchema),
  parents: z.record(z.string(), z.object({ title: z.string(), type: z.string() })),
  pullRequests: z.record(z.string(), pullRequestSchema),
  reviews: z.record(z.string(), reviewSchema),
});
export type StatWorkItem = z.infer<typeof workItemSchema>;
export type StatPullRequest = z.infer<typeof pullRequestSchema>;
export type StatReview = z.infer<typeof reviewSchema>;
export type StatisticsStore = z.infer<typeof storeSchema>;

export interface HistoryBatch {
  accountKey: string;
  workItems: StatWorkItem[];
  parents: Record<string, { title: string; type: string }>;
  pullRequests: StatPullRequest[];
  reviews: StatReview[];
  warnings: string[];
}
/** Charge depuis Azure DevOps ce qui a changé depuis `since` (null = historique complet). */
export type HistoryLoader = (since: (accountKey: string) => Promise<Date | null>, signal: AbortSignal, progress: (message: string) => void) => Promise<HistoryBatch>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const isBug = (type: string) => /^(?:bug|bogue|issue|probl[eè]me)$/i.test(type.trim());
const isTask = (type: string) => type.trim().toLowerCase() === 'task' || type.trim().toLowerCase() === 'tâche';
const isDone = (item: StatWorkItem) => !/^removed|supprim/i.test(item.state.trim())
  && (!!item.closedDate || /^(?:closed|done|resolved|completed|fermée?|terminée?|résolue?)$/i.test(item.state.trim()));
const isInCourt = (state: string) => /^(?:active|actif|revue de code|prêt au sprint|new)$/i.test(state.trim());

export function repositoryWorkload(name: string): StatWorkload | null {
  if (/(?:^|[-_.])la(?:[-_.]|$)|logic-?app/i.test(name)) return 'logic-app';
  if (/(?:^|[-_.])(?:af|fa|func)(?:[-_.]|$)|function/i.test(name)) return 'azure-function';
  if (/(?:^|[-_.])ms(?:[-_.]|$)|micro-?service/i.test(name)) return 'microservice';
  return null;
}

/** Monday 00:00 local of the week containing `date`. */
function weekStart(date: Date): Date {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  day.setDate(day.getDate() - (day.getDay() + 6) % 7);
  return day;
}

const TIERS = ['Apprenti', 'Écuyer', 'Chevalier', 'Tueur de dragons', 'Légende'] as const;
const BADGES = [
  { id: 'logic-app', name: 'Dompteur de Logic Apps', unit: 'missions Logic App terminées', thresholds: [3, 10, 25, 50] },
  { id: 'azure-function', name: 'Forgeron des Functions', unit: 'missions Azure Function terminées', thresholds: [3, 10, 25, 50] },
  { id: 'microservice', name: 'Architecte des microservices', unit: 'missions microservice terminées', thresholds: [3, 10, 25, 50] },
  { id: 'bugs', name: 'Chasseur de bugs', unit: 'bugs et issues résolus', thresholds: [1, 5, 15, 30] },
  { id: 'pull-requests', name: 'Bâtisseur de PR', unit: 'PR fusionnées', thresholds: [5, 20, 50, 100] },
  { id: 'reviews', name: 'Gardien des revues', unit: 'PR révisées', thresholds: [5, 20, 50, 100] },
  { id: 'hours', name: 'Endurance du dragon', unit: 'heures déclarées', thresholds: [40, 160, 400, 800] },
  { id: 'versatile', name: 'Lame polyvalente', unit: 'domaines maîtrisés (3 missions ou plus)', thresholds: [1, 2, 3, 3] },
] as const;

/** XP cumulée sur la période ; un développeur régulier sur un an se situe vers le milieu de Chevalier. */
const XP_PER = { missions: 10, bugs: 5, pullRequests: 4, reviews: 3, hours: 1 } as const;
export const RANK_THRESHOLDS = [0, 150, 400, 1300, 2500] as const;

export function computeRank(totals: { missions: number; bugs: number; hours: number; pullRequests: number; reviews: number }) {
  const sources = (Object.keys(XP_PER) as Array<keyof typeof XP_PER>)
    .map((source) => ({ source, count: totals[source], xp: Math.round(totals[source] * XP_PER[source]) }));
  const xp = sources.reduce((sum, entry) => sum + entry.xp, 0);
  const tier = RANK_THRESHOLDS.filter((threshold) => xp >= threshold).length - 1;
  const floor = RANK_THRESHOLDS[tier]!;
  const next = RANK_THRESHOLDS[tier + 1] ?? null;
  return {
    tier, name: TIERS[tier]!, xp, floor, next,
    progress: next === null ? 1 : Math.round(((xp - floor) / (next - floor)) * 100) / 100,
    thresholds: [...RANK_THRESHOLDS], sources,
  };
}

export interface Badge {
  id: string; name: string; unit: string;
  /** 0 = pas encore obtenu ; 1 à 4 = Écuyer → Légende. */
  tier: number; tierName: string; value: number;
  /** Seuil du palier suivant, null au palier maximal. */
  next: number | null;
  /** Seuils Écuyer → Légende (les paliers peuvent partager un seuil). */
  thresholds?: number[];
}

export function computeStatistics(store: StatisticsStore, now = new Date()) {
  const start = new Date(now.getTime() - HISTORY_DAYS * DAY);
  const inWindow = (value: string | null) => !!value && Date.parse(value) >= start.getTime() && Date.parse(value) <= now.getTime();
  const workloadOf = (title: string, parentTitle?: string): StatWorkload =>
    detectWorkload(title) ?? (parentTitle ? detectWorkload(parentTitle) : null) ?? 'other';

  const missions = new Map<number, { workload: StatWorkload; date: string; bug: boolean }>();
  const completedTasks: Array<{ workload: StatWorkload; date: string; bug: boolean }> = [];
  const hoursByItem: Array<{ workload: StatWorkload; date: string; hours: number }> = [];
  for (const item of Object.values(store.workItems)) {
    if (!isDone(item)) continue;
    const date = item.closedDate ?? item.changedDate;
    if (!inWindow(date)) continue;
    const parent = item.parentId ? store.parents[item.parentId] ?? store.workItems[item.parentId] : undefined;
    const workload = workloadOf(isTask(item.type) && parent ? parent.title : item.title, parent?.title);
    const bug = isBug(isTask(item.type) && parent ? parent.type : item.type);
    
    // Pour les missions : compte les parents (ancien comportement)
    const rootId = isTask(item.type) && item.parentId ? item.parentId : item.id;
    const existing = missions.get(rootId);
    if (!existing || date > existing.date) missions.set(rootId, { workload, date, bug: bug || !!existing?.bug });
    
    // Pour les tâches terminées : compte toutes les tâches qui ne sont plus dans "ma cour"
    if (!isInCourt(item.state)) {
      completedTasks.push({ workload, date, bug });
    }
    
    if (item.completedWork) hoursByItem.push({ workload, date, hours: item.completedWork });
  }
  const prs = Object.values(store.pullRequests)
    .filter((pr) => pr.status === 'completed' && inWindow(pr.closedDate ?? pr.creationDate))
    .map((pr) => ({ workload: detectWorkload(pr.title) ?? repositoryWorkload(pr.repository) ?? 'other' as StatWorkload, date: pr.closedDate ?? pr.creationDate, repository: pr.repository }));
  const reviews = Object.values(store.reviews)
    .filter((review) => review.vote !== 0 && inWindow(review.creationDate))
    .map((review) => ({ workload: detectWorkload(review.title) ?? repositoryWorkload(review.repository) ?? 'other' as StatWorkload, date: review.creationDate }));

  const totals = Object.fromEntries(WORKLOADS.map((workload) => [workload, { missions: 0, hours: 0, pullRequests: 0, reviews: 0 }])) as
    Record<StatWorkload, { missions: number; hours: number; pullRequests: number; reviews: number }>;
  for (const task of completedTasks) totals[task.workload].missions++;
  for (const entry of hoursByItem) totals[entry.workload].hours += entry.hours;
  for (const pr of prs) totals[pr.workload].pullRequests++;
  for (const review of reviews) totals[review.workload].reviews++;
  for (const workload of WORKLOADS) totals[workload].hours = Math.round(totals[workload].hours * 10) / 10;

  // 12 dernières semaines, de la plus ancienne à la courante.
  const currentWeek = weekStart(now);
  const weeks = Array.from({ length: 12 }, (_, index) => {
    const startOfWeek = new Date(currentWeek);
    startOfWeek.setDate(startOfWeek.getDate() - (11 - index) * 7);
    return { start: isoDate(new Date(startOfWeek.getTime() - startOfWeek.getTimezoneOffset() * 60_000)), from: startOfWeek.getTime(),
      byWorkload: Object.fromEntries(WORKLOADS.map((workload) => [workload, { points: 0, hours: 0 }])) as Record<StatWorkload, { points: number; hours: number }> };
  });
  const addToWeek = (date: string, workload: StatWorkload, points: number, hours = 0) => {
    const time = Date.parse(date);
    for (let index = weeks.length - 1; index >= 0; index--) {
      if (time >= weeks[index]!.from) {
        if (index === weeks.length - 1 || time < weeks[index + 1]!.from) {
          weeks[index]!.byWorkload[workload].points += points;
          weeks[index]!.byWorkload[workload].hours += hours;
        }
        return;
      }
    }
  };
  for (const mission of missions.values()) addToWeek(mission.date, mission.workload, 1);
  for (const entry of hoursByItem) addToWeek(entry.date, entry.workload, 0, entry.hours);
  for (const pr of prs) addToWeek(pr.date, pr.workload, 1);
  for (const review of reviews) addToWeek(review.date, review.workload, 1);

  // Focus récent : activité des 14 derniers jours, par domaine.
  const recentStart = now.getTime() - 14 * DAY;
  const recent = Object.fromEntries(WORKLOADS.map((workload) => [workload, 0])) as Record<StatWorkload, number>;
  for (const entry of [...missions.values(), ...prs, ...reviews]) if (Date.parse(entry.date) >= recentStart) recent[entry.workload]++;
  const ranked = (values: Record<StatWorkload, number>) => WORKLOADS.filter((workload) => workload !== 'other' && values[workload] > 0)
    .sort((a, b) => values[b] - values[a]);
  const overall = Object.fromEntries(WORKLOADS.map((workload) => [workload,
    totals[workload].missions * 3 + totals[workload].pullRequests * 2 + totals[workload].reviews])) as Record<StatWorkload, number>;

  const bugs = [...missions.values()].filter((mission) => mission.bug).length;
  const hours = Math.round(hoursByItem.reduce((sum, entry) => sum + entry.hours, 0) * 10) / 10;
  const versatile = (['logic-app', 'azure-function', 'microservice'] as const).filter((workload) => totals[workload].missions >= 3).length;
  const values: Record<typeof BADGES[number]['id'], number> = {
    'logic-app': totals['logic-app'].missions,
    'azure-function': totals['azure-function'].missions,
    microservice: totals.microservice.missions,
    bugs, 'pull-requests': prs.length, reviews: reviews.length, hours, versatile,
  };
  const badges: Badge[] = BADGES.map((badge) => {
    const value = values[badge.id];
    const thresholds = badge.id === 'versatile' ? [1, 2, 3] : [...badge.thresholds];
    // Légende polyvalente : les trois domaines à 10 missions ou plus, pas seulement 3.
    const versatileLegend = badge.id === 'versatile' && (['logic-app', 'azure-function', 'microservice'] as const).every((workload) => totals[workload].missions >= 10);
    const tier = thresholds.filter((threshold) => value >= threshold).length + (versatileLegend ? 1 : 0);
    const next = thresholds.find((threshold) => value < threshold) ?? null;
    return { id: badge.id, name: badge.name, unit: badge.unit, tier, tierName: TIERS[tier]!, value, next, thresholds: [...badge.thresholds] };
  });

  return {
    period: { start: start.toISOString(), end: now.toISOString() },
    totals: { missions: completedTasks.length, bugs, hours, pullRequests: prs.length, reviews: reviews.length },
    rank: computeRank({ missions: completedTasks.length, bugs, hours, pullRequests: prs.length, reviews: reviews.length }),
    workloads: totals,
    strengths: ranked(overall),
    recentFocus: ranked(recent),
    recent,
    weeks: weeks.map(({ start: weekStartDate, byWorkload }) => ({ start: weekStartDate, byWorkload })),
    badges,
  };
}
export type Statistics = ReturnType<typeof computeStatistics>;

/** Lecture Azure DevOps (lecture seule) des éléments, PR et revues de l'utilisateur connecté. */
export function azureHistoryLoader(
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
): HistoryLoader {
  return async (sinceFor, signal, progress) => {
    const { call } = await createAzureClient(authorizationProvider, (input, init) => request(input, { ...init, signal }));
    progress('Identification du compte…');
    const { identity, projects } = await loadScope(call);
    const userId = identity.data.authenticatedUser.id;
    const accountKey = createHash('sha256').update(userId).digest('hex');
    const now = new Date();
    const since = await sinceFor(accountKey);
    const from = since ?? new Date(now.getTime() - HISTORY_DAYS * DAY);
    const prFrom = since ? new Date(Math.min(since.getTime(), now.getTime() - PR_REFRESH_DAYS * DAY)) : from;
    const batch: HistoryBatch = { accountKey, workItems: [], parents: {}, pullRequests: [], reviews: [], warnings: [] };
    const itemFields = ['System.Title', 'System.WorkItemType', 'System.State', 'System.ChangedDate', 'System.Parent',
      'Microsoft.VSTS.Common.ClosedDate', 'Microsoft.VSTS.Scheduling.CompletedWork'];
    const itemSchema = z.object({ id: z.number().int().positive(), fields: z.object({
      'System.Title': z.string(), 'System.WorkItemType': z.string(), 'System.State': z.string(), 'System.ChangedDate': z.string(),
      'System.Parent': z.number().int().positive().optional(),
      'Microsoft.VSTS.Common.ClosedDate': z.string().nullable().optional(),
      'Microsoft.VSTS.Scheduling.CompletedWork': z.number().finite().nonnegative().nullable().optional(),
    }) });
    const prItem = z.object({
      pullRequestId: z.number().int().positive(), title: z.string(), status: z.enum(['active', 'completed', 'abandoned']),
      creationDate: z.string(), closedDate: z.string().nullable().optional(),
      repository: z.object({ name: z.string() }),
      createdBy: z.object({ id: z.string() }).optional(),
      reviewers: z.array(z.object({ id: z.string(), vote: z.number().int().optional() })).optional(),
    });
    let done = 0;
    const loadProject = async (project: { id: string; name: string }) => {
      const path = encodeURIComponent(project.id);
      try {
        const query = await call(`/${path}/_apis/wit/wiql?api-version=7.1`, z.object({ workItems: z.array(z.object({ id: z.number() })) }), {
          query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AssignedTo] EVER @Me AND [System.ChangedDate] >= '${isoDate(from)}'`,
        });
        const ids = query.data.workItems.map((item) => item.id);
        const parentIds = new Set<number>();
        for (let offset = 0; offset < ids.length; offset += 200) {
          signal.throwIfAborted();
          const page = await call(`/${path}/_apis/wit/workitemsbatch?api-version=7.1`, z.object({ value: z.array(itemSchema) }),
            { ids: ids.slice(offset, offset + 200), fields: itemFields, errorPolicy: 'Omit' });
          for (const item of page.data.value) {
            const parentId = item.fields['System.Parent'] ?? null;
            if (parentId) parentIds.add(parentId);
            batch.workItems.push({
              id: item.id, title: item.fields['System.Title'], type: item.fields['System.WorkItemType'], state: item.fields['System.State'],
              project: project.name, changedDate: item.fields['System.ChangedDate'],
              closedDate: item.fields['Microsoft.VSTS.Common.ClosedDate'] ?? null, parentId,
              completedWork: item.fields['Microsoft.VSTS.Scheduling.CompletedWork'] ?? null,
            });
          }
        }
        for (const id of ids) parentIds.delete(id);
        const parents = [...parentIds];
        for (let offset = 0; offset < parents.length; offset += 200) {
          const page = await call('/_apis/wit/workitemsbatch?api-version=7.1', z.object({ value: z.array(z.object({
            id: z.number().int().positive(), fields: z.object({ 'System.Title': z.string(), 'System.WorkItemType': z.string() }),
          }).nullable()) }), { ids: parents.slice(offset, offset + 200), fields: ['System.Title', 'System.WorkItemType'], errorPolicy: 'Omit' });
          for (const parent of page.data.value) {
            if (parent) batch.parents[parent.id] = { title: parent.fields['System.Title'], type: parent.fields['System.WorkItemType'] };
          }
        }
        for (const role of ['creatorId', 'reviewerId'] as const) {
          for (let skip = 0; ; skip += PAGE_SIZE) {
            signal.throwIfAborted();
            const params = new URLSearchParams({
              'api-version': '7.1', [`searchCriteria.${role}`]: userId, 'searchCriteria.status': 'all',
              'searchCriteria.queryTimeRangeType': 'created', 'searchCriteria.minTime': prFrom.toISOString(),
              'searchCriteria.maxTime': now.toISOString(), '$top': String(PAGE_SIZE), '$skip': String(skip),
            });
            const page = await call(`/${path}/_apis/git/pullrequests?${params}`, z.object({ value: z.array(prItem) }));
            for (const pr of page.data.value) {
              const base = {
                id: pr.pullRequestId, title: pr.title, repository: pr.repository.name, project: project.name,
                status: pr.status, creationDate: pr.creationDate, closedDate: pr.closedDate ?? null,
              };
              if (role === 'creatorId') batch.pullRequests.push(base);
              else if (pr.createdBy?.id !== userId) {
                batch.reviews.push({ ...base, vote: pr.reviewers?.find((reviewer) => reviewer.id === userId)?.vote ?? 0 });
              }
            }
            if (page.data.value.length < PAGE_SIZE) break;
          }
        }
      } catch (error) {
        if (signal.aborted) throw error;
        batch.warnings.push(`${project.name} : ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        progress(`Lecture des projets Azure DevOps · ${++done}/${projects.length}`);
      }
    };
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(PROJECT_CONCURRENCY, projects.length) }, async () => {
      while (next < projects.length) await loadProject(projects[next++]!);
    }));
    return batch;
  };
}

export interface StatisticsState {
  /** Identifiant opaque du compte du cache, pour les préférences locales. */
  accountKey?: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
  /** Vrai pendant la toute première collecte : rien n'est encore en cache pour ce compte. */
  firstSync: boolean;
  progress: string | null;
  syncedAt: string | null;
  warnings: string[];
  error?: string;
  statistics: Statistics | null;
}

export class StatisticsService {
  private account: string | undefined;
  private store: StatisticsStore | null = null;
  private controller: AbortController | null = null;
  private done: Promise<void> = Promise.resolve();
  private status: StatisticsState['status'] = 'idle';
  private firstSync = false;
  private progress: string | null = null;
  private warnings: string[] = [];
  private error: string | undefined;

  constructor(private readonly options: { directory?: string; load?: HistoryLoader; now?: () => Date } = {}) {}

  private get directory() { return this.options.directory ?? join(homedir(), '.nexus-fondftq', 'statistics'); }
  private file(account: string) { return join(this.directory, `${createHash('sha256').update(account).digest('hex').slice(0, 32)}.json`); }
  private now() { return this.options.now?.() ?? new Date(); }

  private async read(account: string): Promise<StatisticsStore | null> {
    let text: string;
    try { text = await readFile(this.file(account), 'utf8'); } catch { return null; }
    try {
      const parsed = storeSchema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : null;
    } catch { return null; }
  }

  private async write(account: string, store: StatisticsStore): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, `.statistics-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(store), { mode: 0o600 });
      await rename(temporary, this.file(account));
    } finally { await rm(temporary, { force: true }); }
  }

  private get pointer() { return join(this.directory, 'current.json'); }

  private async lastAccount(): Promise<string | undefined> {
    try {
      const parsed = z.object({ account: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(JSON.parse(await readFile(this.pointer, 'utf8')));
      return parsed.success ? parsed.data.account : undefined;
    } catch { return undefined; }
  }

  /** Statistiques en cache du dernier compte synchronisé, sans aucun appel Azure. */
  async get(account?: string): Promise<StatisticsState> {
    const key = account ?? this.account ?? await this.lastAccount();
    if (key && key !== this.account) {
      this.account = key;
      this.store = await this.read(key);
    }
    const store = key ? this.store : null;
    return {
      status: this.status, firstSync: this.firstSync, progress: this.progress, warnings: this.warnings,
      ...(this.error ? { error: this.error } : {}),
      ...(key ? { accountKey: key } : {}),
      syncedAt: store?.syncedAt ?? null,
      statistics: store ? computeStatistics(store, this.now()) : null,
    };
  }

  /** Lance une synchronisation en arrière-plan si le cache est absent, périmé ou si `refresh` est demandé. */
  async start(account: string | undefined, refresh = false): Promise<StatisticsState> {
    const current = await this.get(account);
    if (this.status === 'running') return current;
    if (!refresh && this.store && this.now().getTime() - Date.parse(this.store.syncedAt) < STALE_AFTER) return current;
    const controller = new AbortController();
    this.controller = controller;
    this.status = 'running';
    this.error = undefined;
    this.firstSync = !this.store;
    this.progress = 'Préparation de la collecte…';
    this.done = this.run(controller.signal);
    return this.get(account);
  }

  private async run(signal: AbortSignal): Promise<void> {
    try {
      const startedAt = this.now();
      let existing: StatisticsStore | null = null;
      const batch = await (this.options.load ?? azureHistoryLoader())(async (accountKey) => {
        existing = accountKey === this.account ? this.store : await this.read(accountKey);
        this.firstSync = !existing;
        if (!existing || Date.parse(existing.syncedAt) < startedAt.getTime() - HISTORY_DAYS * DAY) return null;
        return new Date(Date.parse(existing.syncedAt) - OVERLAP_DAYS * DAY);
      }, signal, (message) => { if (!signal.aborted) this.progress = message; });
      signal.throwIfAborted();
      const base: StatisticsStore = existing ?? { version: 1, syncedAt: '', workItems: {}, parents: {}, pullRequests: {}, reviews: {} };
      const limit = startedAt.getTime() - HISTORY_DAYS * DAY;
      const store: StatisticsStore = {
        version: 1, syncedAt: startedAt.toISOString(),
        workItems: { ...base.workItems, ...Object.fromEntries(batch.workItems.map((item) => [item.id, item])) },
        parents: { ...base.parents, ...batch.parents },
        pullRequests: { ...base.pullRequests, ...Object.fromEntries(batch.pullRequests.map((pr) => [pr.id, pr])) },
        reviews: { ...base.reviews, ...Object.fromEntries(batch.reviews.map((review) => [review.id, review])) },
      };
      // On ne garde que la fenêtre analysée pour que le fichier reste petit.
      for (const [id, item] of Object.entries(store.workItems)) if (Date.parse(item.changedDate) < limit) delete store.workItems[id];
      for (const [id, pr] of Object.entries(store.pullRequests)) if (Date.parse(pr.closedDate ?? pr.creationDate) < limit) delete store.pullRequests[id];
      for (const [id, review] of Object.entries(store.reviews)) if (Date.parse(review.creationDate) < limit) delete store.reviews[id];
      await this.write(batch.accountKey, store);
      if (signal.aborted) return;
      await writeFile(this.pointer, JSON.stringify({ account: batch.accountKey }), { mode: 0o600 });
      this.account = batch.accountKey;
      this.store = store;
      this.warnings = batch.warnings;
      this.status = 'completed';
    } catch (error) {
      if (signal.aborted) return;
      this.status = 'failed';
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (!signal.aborted) { this.progress = null; this.firstSync = false; }
    }
  }

  /** À appeler quand la connexion Azure DevOps change : le cache disque, propre à chaque compte, est conservé. */
  async clear(): Promise<void> {
    this.controller?.abort(new Error('La connexion Azure DevOps a changé.'));
    await this.done;
    await rm(this.pointer, { force: true });
    this.account = undefined;
    this.store = null;
    this.status = 'idle';
    this.firstSync = false;
    this.progress = null;
    this.warnings = [];
    this.error = undefined;
  }
}
