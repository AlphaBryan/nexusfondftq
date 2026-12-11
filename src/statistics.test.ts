import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeStatistics, StatisticsService, type HistoryBatch, type HistoryLoader, type StatisticsStore, type StatWorkItem } from './statistics.js';

const now = new Date('2026-12-02T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const item = (id: number, title: string, overrides: Partial<StatWorkItem> = {}): StatWorkItem => ({
  id, title, type: 'User Story', state: 'Closed', project: 'Projet', changedDate: daysAgo(3), closedDate: daysAgo(3), parentId: null, completedWork: null, ...overrides,
});
const store = (workItems: StatWorkItem[], extra: Partial<StatisticsStore> = {}): StatisticsStore => ({
  version: 1, syncedAt: now.toISOString(), parents: {}, pullRequests: {}, reviews: {},
  workItems: Object.fromEntries(workItems.map((entry) => [entry.id, entry])), ...extra,
});

describe('computeStatistics', () => {
  it('rattache les tâches au domaine de leur parent et déduit forces, focus récent et badges', () => {
    const logicApps = Array.from({ length: 10 }, (_, index) => item(100 + index, `[LA] Flux ${index}`, { closedDate: daysAgo(60 + index), changedDate: daysAgo(60 + index) }));
    const stats = computeStatistics(store([
      ...logicApps,
      item(1, 'Développement', { type: 'Task', parentId: 50, completedWork: 6, closedDate: daysAgo(1) }),
      item(2, 'Tests', { type: 'Task', parentId: 50, completedWork: 2, closedDate: daysAgo(2) }),
      item(3, 'Corriger le tri', { type: 'Bug', closedDate: daysAgo(400), changedDate: daysAgo(400) }),
      item(4, 'En cours', { state: 'Active', closedDate: null }),
    ], {
      parents: { 50: { title: '[MS] Données entreprise - Tri', type: 'Bug' } },
      pullRequests: { 7: { id: 7, title: 'Ajout OrderBy', repository: 'ms-donnees-entreprise', project: 'Projet', status: 'completed', creationDate: daysAgo(5), closedDate: daysAgo(4) } },
    }), now);

    expect(stats.totals).toEqual({ missions: 11, bugs: 1, hours: 8, pullRequests: 1, reviews: 0 });
    expect(stats.workloads['logic-app'].missions).toBe(10);
    expect(stats.workloads.microservice).toEqual({ missions: 1, hours: 8, pullRequests: 1, reviews: 0 });
    expect(stats.strengths[0]).toBe('logic-app');
    expect(stats.recentFocus).toEqual(['microservice']);
    expect(stats.weeks).toHaveLength(12);
    expect(stats.weeks.at(-1)!.byWorkload.microservice.hours).toBe(8);
    const badge = (id: string) => stats.badges.find((entry) => entry.id === id)!;
    expect(badge('logic-app')).toMatchObject({ tier: 2, tierName: 'Chevalier', value: 10, next: 25 });
    expect(badge('bugs')).toMatchObject({ tier: 1, tierName: 'Écuyer', next: 5 });
    expect(badge('azure-function')).toMatchObject({ tier: 0, next: 3 });
  });
});

describe('StatisticsService', () => {
  const directories: string[] = [];
  afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });
  const directory = async () => { const path = await mkdtemp(join(tmpdir(), 'nexus-stats-')); directories.push(path); return path; };
  const account = 'a'.repeat(64);
  const loader = (batch: Partial<HistoryBatch>, seen: Array<Date | null>, key = account): HistoryLoader => async (since, _signal, progress) => {
    seen.push(await since(key));
    progress('Lecture');
    return { accountKey: key, workItems: [], parents: {}, pullRequests: [], reviews: [], warnings: [], ...batch };
  };
  const settle = async (service: StatisticsService) => vi.waitFor(async () => expect((await service.get()).status).not.toBe('running'));

  it('fait une collecte complète la première fois, puis relit le cache au redémarrage et ne demande que les changements', async () => {
    const path = await directory();
    const seen: Array<Date | null> = [];
    const first = new StatisticsService({ directory: path, now: () => now, load: loader({ workItems: [item(1, '[LA] Premier')] }, seen) });
    expect(await first.start(undefined)).toMatchObject({ status: 'running', firstSync: true });
    await settle(first);
    expect(seen).toEqual([null]);
    expect((await first.get()).statistics?.totals.missions).toBe(1);

    const load = vi.fn(loader({ workItems: [item(2, '[AF] Second')] }, seen));
    const restarted = new StatisticsService({ directory: path, now: () => now, load });
    expect((await restarted.get()).statistics?.totals.missions).toBe(1);
    await restarted.start(undefined);
    expect(load).not.toHaveBeenCalled();

    expect(await restarted.start(undefined, true)).toMatchObject({ status: 'running', firstSync: false });
    await settle(restarted);
    expect(seen[1]).toEqual(new Date(now.getTime() - 2 * 86_400_000));
    expect((await restarted.get()).statistics?.workloads).toMatchObject({ 'logic-app': { missions: 1 }, 'azure-function': { missions: 1 } });
    expect((await readdir(path)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('isole chaque compte et oublie le dernier compte quand la connexion change', async () => {
    const path = await directory();
    const seen: Array<Date | null> = [];
    const service = new StatisticsService({ directory: path, now: () => now, load: loader({ workItems: [item(1, '[LA] A')] }, seen) });
    await service.start(undefined);
    await settle(service);
    await service.clear();
    expect((await service.get()).statistics).toBeNull();

    const other = new StatisticsService({ directory: path, now: () => now, load: loader({}, seen, 'b'.repeat(64)) });
    await other.start(undefined, true);
    await settle(other);
    expect(seen).toEqual([null, null]);
    expect((await other.get()).statistics?.totals.missions).toBe(0);
  });
});
