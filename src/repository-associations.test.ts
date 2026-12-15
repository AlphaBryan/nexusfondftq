import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AzureDashboard, getAzurePullRequestHistory } from './azure-devops.js';
import { loadRepositoryContext, RepositoryAssociations, repositoryScope, type Repository, type RepositoryContext } from './repository-associations.js';

type History = Awaited<ReturnType<typeof getAzurePullRequestHistory>>;
const history: History = { startDate: '2026-11-19T00:00:00Z', endDate: '2026-12-02T18:00:00Z', pullRequests: [], errors: [] };
const loadHistory = async () => history;
const repo = (id: string, name: string): Repository => ({
  id, name, project: 'Code', url: `https://fstq.visualstudio.com/Code/_git/${id}`,
});
const repositories = [repo('alpha', 'az-la-alpha-transfert-fichiers'), repo('beta', 'az-la-beta-transfert-fichiers')];
function item(id: number, state = 'Active') {
  return {
    id, title: '[LA] Transfert fichiers - Ajustement', state, type: 'User Story',
    project: 'Travail', changedDate: '2026-12-02T00:00:00Z', url: `https://fstq.visualstudio.com/Travail/_workitems/edit/${id}`,
  };
}
function dashboard(items: AzureDashboard['workItems'] = [item(1)]): AzureDashboard {
  return { accountKey: 'synthetic-account', workItems: items, contextParents: [], pullRequests: [], errors: [] };
}
function context(board: AzureDashboard): RepositoryContext {
  return {
    repositories, items: repositoryScope(board).map((item) => ({
      id: item.id, title: item.title, project: item.project, text: 'Comportement à clarifier.', explicitRepositoryIds: [],
    })),
    examples: [], warnings: [],
  };
}
const documentsSchema = z.array(z.object({ workItemId: z.number(), candidates: z.array(z.object({ id: z.string() })) }));
const suggest = (prompt: string) => JSON.stringify({
  items: documentsSchema.parse(JSON.parse(prompt)).map((document) => ({
    workItemId: document.workItemId, repositoryIds: [document.candidates[0]!.id], confidence: 'medium', reason: 'Association fictive à valider.',
  })),
});

let directory: string;
let services: RepositoryAssociations[];
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'nexus-repository-test-')); services = []; });
afterEach(async () => {
  await Promise.all(services.map((service) => service.stop()));
  await rm(directory, { recursive: true, force: true });
});
function service(board: AzureDashboard, inference = vi.fn(async (prompt: string, _signal: AbortSignal) => suggest(prompt)), data = context(board)) {
  const loadContext = vi.fn(async () => data);
  const associations = new RepositoryAssociations(inference, { cacheDirectory: directory, loadContext });
  services.push(associations);
  return { associations, inference, loadContext, data };
}
async function finished(associations: RepositoryAssociations) {
  await vi.waitFor(() => expect(associations.get().status).not.toBe('running'), { timeout: 5000 });
  return associations.get();
}

describe('association des dépôts', () => {
  it('retient la détection sans validation humaine, et arrête toute recherche lorsque désactivée', async () => {
    const board = dashboard();
    const test = service(board);
    test.associations.start(board, loadHistory);
    await finished(test.associations);
    expect(test.associations.repositoriesFor(1)).toMatchObject({ confirmed: false, accepted: true });
    const calls = test.inference.mock.calls.length;
    const loads = test.loadContext.mock.calls.length;
    const history = vi.fn(loadHistory);
    test.associations.start(board, history, true, false);
    await finished(test.associations);
    expect(test.associations.repositoriesFor(1)).toMatchObject({ confirmed: false, accepted: false });
    expect(history).not.toHaveBeenCalled();
    expect(test.inference).toHaveBeenCalledTimes(calls);
    expect(test.loadContext).toHaveBeenCalledTimes(loads);
    await test.associations.confirm(1, ['alpha']);
    const restarted = service(board);
    restarted.associations.start(board, history, false, false);
    await finished(restarted.associations);
    expect(restarted.associations.repositoriesFor(1)).toMatchObject({ confirmed: true, accepted: true, repositories: [repositories[0]] });
    expect(restarted.loadContext).not.toHaveBeenCalled();
    expect(restarted.inference).not.toHaveBeenCalled();
  });

  it('utilise les mêmes groupes que le dashboard, exclut QA TA et les tâches fermées, et priorise Dans ma cour', () => {
    const board = dashboard([item(2, 'QA TI'), item(3, 'Closed'), item(4, 'QA TA'), { ...item(5), type: 'Task', parentId: 90 }]);
    board.contextParents = [item(90)];
    expect(repositoryScope(board).map((item) => item.id)).toEqual([90, 2]);
  });

  it('charge les champs utiles et les liens PR dans un autre projet sans lire de code ni suivre de lien externe', async () => {
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://fstq.visualstudio.com');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic');
      let body: object;
      if (url.pathname.endsWith('/git/repositories')) {
        body = { value: url.pathname.startsWith('/Code/') ? [{ id: 'alpha', name: repositories[0]!.name }, { id: 'test', name: 'test' }] : [] };
      } else if (url.pathname.endsWith('/pullRequests/7/workitems')) body = { value: [{ id: '1' }] };
      else if (url.pathname.endsWith('/workitemsbatch')) {
        expect(JSON.parse(String(init?.body))['$expand']).toBe('Relations');
        body = { value: [{ id: 1, fields: {
          'System.Title': item(1).title,
          'Custom.Besoindaffaires': '<p>Besoin fictif</p>',
          'Microsoft.VSTS.TCM.ReproSteps': '<p>Un test</p><a href="https://fstq.visualstudio.com/Code/_git/alpha">Dépôt</a><a href="https://fstq.visualstudio.com/Code/_git/alpha%ZZ">Lien mal encodé</a>',
        } }] };
      } else throw new Error(`Requête inattendue : ${url.pathname}`);
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    });
    const result = await loadRepositoryContext([item(1)], {
      ...history, pullRequests: [{
        id: 7, title: 'PR fictive', repository: repositories[0]!.name, project: 'Code',
        url: 'https://fstq.visualstudio.com/Code/_git/alpha/pullrequest/7', status: 'completed', creationDate: history.endDate,
      }],
    }, new AbortController().signal, request, async () => 'Bearer synthetic');
    expect(result.items[0]).toMatchObject({ text: expect.stringContaining('Besoin fictif'), explicitRepositoryIds: ['alpha'] });
    expect(result.examples).toEqual([{ workItemId: 1, title: item(1).title, repositoryId: 'alpha', pullRequestId: 7 }]);
    expect(result.warnings).toContain('Élément 1 : lien de dépôt mal encodé.');
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('conserve plusieurs dépôts confirmés et un dépôt explicitement cité sans appeler Copilot', async () => {
    const board = dashboard([item(1), item(2)]);
    const test = service(board);
    test.data.examples = repositories.map((repo, index) => ({ workItemId: 1, title: item(1).title, repositoryId: repo.id, pullRequestId: index + 10 }));
    test.data.items[1]!.explicitRepositoryIds = ['beta'];
    test.associations.start(board, loadHistory);
    const state = await finished(test.associations);
    expect(state.status).toBe('completed');
    expect(state.items['1']!.matches.map((match) => [match.repository.id, match.source])).toEqual([['alpha', 'pr'], ['beta', 'pr']]);
    expect(state.items['2']!.matches[0]!.source).toBe('description');
    expect(test.inference).not.toHaveBeenCalled();
    expect(test.loadContext.mock.calls[0]).toBeDefined();
  });

  it('retrouve un dépôt via le lien PR natif de la tâche même sans PR récente et avec un autre projet', async () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const repositoryId = '22222222-2222-4222-8222-222222222222';
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input)).pathname;
      let body: object;
      if (path === '/Travail/_apis/git/repositories') body = { value: [] };
      else if (path === `/${projectId}/_apis/git/repositories`) body = { value: [{ id: repositoryId, name: 'depot-lie', project: { name: 'Code' } }] };
      else if (path.endsWith('/workitemsbatch')) {
        expect(JSON.parse(String(init?.body))['$expand']).toBe('Relations');
        body = { value: [{
          id: 1, fields: { 'System.Title': item(1).title },
          relations: [{ rel: 'ArtifactLink', url: `vstfs:///Git/PullRequestId/${projectId}%2F${repositoryId}%2F7` }],
        }] };
      } else throw new Error(`Requête inattendue : ${path}`);
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    });
    const result = await loadRepositoryContext([item(1)], history, new AbortController().signal, request, async () => 'Bearer synthetic');
    expect(result.repositories[0]).toMatchObject({ id: repositoryId, project: 'Code' });
    expect(result.examples).toEqual([{ workItemId: 1, title: item(1).title, repositoryId, pullRequestId: 7 }]);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('réutilise le cache après redémarrage et n’invalide l’IA que si le contexte documentaire change', async () => {
    const board = dashboard();
    const first = service(board);
    first.associations.start(board, loadHistory);
    expect((await finished(first.associations)).copilotCalls).toBe(1);
    await first.associations.stop();
    const second = service(board);
    second.associations.start(board, loadHistory);
    expect(await finished(second.associations)).toMatchObject({ status: 'completed', cacheHits: 1, copilotCalls: 0 });
    expect(second.inference).not.toHaveBeenCalled();
    second.data.items[0]!.text = 'Un changement documentaire fictif.';
    second.associations.start(board, loadHistory, true);
    expect((await finished(second.associations)).copilotCalls).toBe(1);
    expect(second.inference).toHaveBeenCalledOnce();
  });

  it('groupe les appels par six, traite les tâches courantes avant les 43 éléments testables, et ne classe rien d’autre', async () => {
    const board = dashboard([
      ...Array.from({ length: 43 }, (_, index) => item(index + 100, 'QA TI')),
      ...Array.from({ length: 7 }, (_, index) => item(index + 1)),
      item(900, 'Closed'), item(901, 'QA TA'),
    ]);
    const test = service(board);
    test.associations.start(board, loadHistory);
    const state = await finished(test.associations);
    expect(state).toMatchObject({ status: 'completed', processed: 50, total: 50, copilotCalls: 10 });
    const batches = test.inference.mock.calls.map(([prompt]) => documentsSchema.parse(JSON.parse(prompt)).map((document) => document.workItemId));
    expect(batches.every((batch) => batch.length <= 6)).toBe(true);
    expect(batches.slice(0, 2).flat().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(batches.slice(2).flat().every((id) => id >= 100 && id < 143)).toBe(true);
    expect(state.items['900']).toBeUndefined();
    expect(state.items['901']).toBeUndefined();
  });

  it.each([
    '{"items":[{"workItemId":1,"repositoryIds":["invente"],"confidence":"high","reason":"Non"}]}',
    '{"items":[]}',
    'réponse non JSON',
  ])('refuse une réponse IA hors contrat sans transformer l’échec en association', async (output) => {
    const board = dashboard();
    const test = service(board, vi.fn(async () => output));
    test.associations.start(board, loadHistory);
    const state = await finished(test.associations);
    expect(state.status).toBe('failed');
    expect(state.error).toContain('Réponse Copilot invalide');
    expect(state.items['1']).toBeUndefined();
  });

  it('enregistre la validation humaine d’un dépôt suggéré, la conserve après redémarrage et permet de l’annuler', async () => {
    const board = dashboard();
    const test = service(board);
    test.associations.start(board, loadHistory);
    const suggested = (await finished(test.associations)).items['1']!;
    expect(suggested.matches.map((match) => match.source)).toEqual(['copilot']);
    await expect(test.associations.confirm(1, ['inconnu'])).rejects.toThrow('Seuls les dépôts proposés');
    const confirmed = await test.associations.confirm(1, ['alpha']);
    expect(confirmed.items['1']).toMatchObject({ confirmed: true, matches: [{ repository: { id: 'alpha' }, source: 'user' }] });
    expect(test.associations.repositoriesFor(1)).toEqual({ repositories: [repositories[0]], confirmed: true, accepted: true });

    const restarted = service(board);
    restarted.associations.start(board, loadHistory);
    expect((await finished(restarted.associations)).items['1']).toMatchObject({ confirmed: true, matches: [{ source: 'user' }] });

    const undone = await restarted.associations.confirm(1, null);
    expect(undone.items['1']).toEqual({ matches: suggested.matches, reason: suggested.reason, accepted: true });
    expect((await restarted.associations.confirm(1, [])).items['1']).toMatchObject({ confirmed: true, matches: [] });
    expect(restarted.associations.repositoriesFor(1)).toEqual({ repositories: [], confirmed: true, accepted: true });
  });

  it('ne transforme pas une confiance faible en dépôt confirmé et met aussi cette incertitude en cache', async () => {
    const board = dashboard();
    const test = service(board, vi.fn(async () => JSON.stringify({
      items: [{ workItemId: 1, repositoryIds: ['alpha'], confidence: 'low', reason: 'Description insuffisante.' }],
    })));
    test.associations.start(board, loadHistory);
    expect((await finished(test.associations)).items['1']).toEqual({ matches: [], reason: 'Description insuffisante.', accepted: false });
    test.associations.start(board, loadHistory, true);
    expect((await finished(test.associations)).cacheHits).toBe(1);
    expect(test.inference).toHaveBeenCalledOnce();
  });

  it('conserve le refus explicite des suggestions après redémarrage et nouvelle inférence', async () => {
    const board = dashboard();
    const first = service(board);
    first.associations.start(board, loadHistory);
    expect((await finished(first.associations)).items['1']!.matches).toHaveLength(1);
    expect(first.associations.repositoriesFor(1)).toMatchObject({ confirmed: false });
    await first.associations.confirm(1, []);
    await first.associations.stop();

    const restarted = service(board);
    restarted.data.items[0]!.text = 'Contexte modifié après le refus.';
    restarted.associations.start(board, loadHistory);
    const state = await finished(restarted.associations);
    expect(restarted.inference).toHaveBeenCalledOnce();
    expect(state.items['1']).toMatchObject({
      confirmed: true, matches: [], suggestions: [{ repository: { id: 'alpha' }, source: 'copilot' }],
    });
    expect(restarted.associations.repositoriesFor(1)).toEqual({ repositories: [], confirmed: true, accepted: true });
  });

  it('reprend seulement le lot manquant après une réponse mal formée sans repayer les résultats valides', async () => {
    const board = dashboard(Array.from({ length: 7 }, (_, index) => item(index + 1)));
    const inference = vi.fn(async (prompt: string, _signal: AbortSignal) => suggest(prompt))
      .mockImplementationOnce(async (prompt) => suggest(prompt))
      .mockResolvedValueOnce('Voici une explication au lieu du JSON demandé.');
    const test = service(board, inference);
    test.associations.start(board, loadHistory);
    expect(await finished(test.associations)).toMatchObject({
      status: 'failed', processed: 6, total: 7, copilotCalls: 2,
      error: expect.stringContaining('Les résultats déjà obtenus sont conservés'),
    });
    expect(Object.keys(test.associations.get().items)).toHaveLength(6);
    test.associations.start(board, loadHistory, true);
    expect(await finished(test.associations)).toMatchObject({
      status: 'completed', processed: 7, cacheHits: 6, copilotCalls: 1,
    });
    expect(inference).toHaveBeenCalledTimes(3);
    expect(documentsSchema.parse(JSON.parse(inference.mock.calls[2]![0])).map((document) => document.workItemId)).toEqual([7]);
  });

  it('montre les dépôts déjà trouvés dès le redémarrage et pendant une nouvelle recherche', async () => {
    const board = dashboard([item(1)]);
    const first = service(board);
    first.data.examples = [{ workItemId: 1, title: item(1).title, repositoryId: 'alpha', pullRequestId: 10 }];
    first.associations.start(board, loadHistory);
    expect((await finished(first.associations)).items['1']!.matches[0]!.source).toBe('pr');
    await first.associations.stop();

    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const second = service(board);
    second.loadContext.mockImplementation(async () => { await pending; return second.data; });
    second.associations.start(board, loadHistory);
    await vi.waitFor(() => expect(second.associations.get().items['1']?.matches[0]?.repository.id).toBe('alpha'));
    expect(second.associations.get().status).toBe('running');

    const refreshed = dashboard([{ ...item(1), changedDate: '2026-12-03T00:00:00Z' }]);
    second.associations.start(refreshed, loadHistory);
    expect(second.associations.get().items['1']?.matches[0]?.repository.id).toBe('alpha');
    release();
    expect((await finished(second.associations)).status).toBe('completed');
  });

  it('ne réutilise pas les suggestions d’un autre compte Azure', async () => {
    const board = dashboard();
    const first = service(board);
    first.associations.start(board, loadHistory);
    await finished(first.associations);
    const other = { ...board, accountKey: 'another-synthetic-account' };
    const second = service(other);
    second.associations.start(other, loadHistory);
    expect(await finished(second.associations)).toMatchObject({ status: 'completed', cacheHits: 0, copilotCalls: 1 });
    expect(second.inference).toHaveBeenCalledOnce();
  });

  it('signale un cache corrompu au lieu de relancer silencieusement une requête payante', async () => {
    const board = dashboard();
    const test = service(board);
    test.associations.start(board, loadHistory);
    await finished(test.associations);
    const [accountDirectory] = await readdir(directory);
    await writeFile(join(directory, accountDirectory!, '1.json'), 'broken');
    test.associations.start(board, loadHistory, true);
    expect((await finished(test.associations)).status).toBe('failed');
    expect(test.inference).toHaveBeenCalledOnce();
  });

  it('annule une association en cours et efface les résultats lors d’un changement de connexion', async () => {
    const board = dashboard();
    const test = service(board, vi.fn(async (_prompt, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })));
    test.associations.start(board, loadHistory);
    await vi.waitFor(() => expect(test.inference).toHaveBeenCalledOnce());
    await test.associations.clear();
    expect(test.associations.get()).toMatchObject({ status: 'idle', items: {}, total: 0 });
  });
});
