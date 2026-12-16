import { describe, expect, it, vi } from 'vitest';
import { getAzureDashboard, getAzurePullRequestHistory } from './azure-devops.js';

const userId = '12345678-1234-1234-1234-123456789abc';
const json = (body: object, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } });

describe('Azure DevOps dashboard', () => {
  it('indique comment se reconnecter lorsque Azure refuse l’authentification', async () => {
    const request: typeof fetch = async () => new Response(null, { status: 401 });
    await expect(getAzureDashboard(async () => 'Bearer test', request)).rejects.toThrow(
      'Azure DevOps : erreur HTTP 401. Ouvre l’onglet Connexions et reconnecte-toi à Azure DevOps.',
    );
  });

  it.each([
    [new Date(2026, 11, 2, 12), new Date(2026, 10, 9)],
    [new Date(2026, 10, 30, 12), new Date(2026, 10, 9)],
    [new Date(2026, 11, 6, 12), new Date(2026, 10, 9)],
    [new Date(2027, 0, 3, 12), new Date(2026, 11, 7)],
    [new Date(2026, 2, 15, 12), new Date(2026, 1, 16)],
    [new Date(2026, 10, 8, 12), new Date(2026, 9, 12)],
  ])('borne quatre semaines locales à la création, jusqu’au moment du chargement (%s)', async (now, start) => {
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (url.pathname.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      expect(url.pathname).toBe('/p/_apis/git/pullrequests');
      expect(url.searchParams.get('searchCriteria.creatorId')).toBe(userId);
      expect(url.searchParams.get('searchCriteria.status')).toBe('all');
      expect(url.searchParams.get('searchCriteria.queryTimeRangeType')).toBe('created');
      expect(url.searchParams.get('searchCriteria.minTime')).toBe(start.toISOString());
      expect(url.searchParams.get('searchCriteria.maxTime')).toBe(now.toISOString());
      return json({ value: [
        { pullRequestId: 1, title: 'À la borne', status: 'completed', creationDate: start.toISOString(), repository: { id: 'r', name: 'Repo' } },
        { pullRequestId: 2, title: 'Trop ancienne', status: 'active', creationDate: new Date(start.getTime() - 1).toISOString(), repository: { id: 'r', name: 'Repo' } },
        { pullRequestId: 3, title: 'Future', status: 'abandoned', creationDate: new Date(now.getTime() + 1).toISOString(), repository: { id: 'r', name: 'Repo' } },
      ] });
    };
    const result = await getAzurePullRequestHistory(async () => 'Bearer test', fetchMock, now);
    expect(result.errors).toEqual([]);
    expect(result.startDate).toBe(start.toISOString());
    expect(result.pullRequests.map((pr) => pr.id)).toEqual([1]);
  });

  it('inclut chaque semaine et ses fins de semaine, sans modifier le statut des PR', async () => {
    const now = new Date(2026, 11, 6, 12);
    const dates = [
      new Date(2026, 10, 9), new Date(2026, 10, 15, 23, 59),
      new Date(2026, 10, 16), new Date(2026, 10, 22, 12),
      new Date(2026, 10, 23), new Date(2026, 10, 29, 12),
      new Date(2026, 10, 30), new Date(2026, 11, 5, 12), now,
    ];
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (url.pathname.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      return json({ value: dates.map((date, index) => ({
        pullRequestId: index + 1, title: `PR ${index + 1}`, status: index === 4 ? 'active' : 'completed',
        creationDate: date.toISOString(), repository: { id: 'r', name: 'Repo' },
      })) });
    };
    const result = await getAzurePullRequestHistory(async () => 'Bearer test', fetchMock, now);
    expect(result.pullRequests.map((pr) => pr.id)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(result.pullRequests.find((pr) => pr.id === 5)?.status).toBe('active');
  });

  it('pagine l’historique de tous statuts, déduplique et trie sans charger les commentaires, avec erreurs partielles explicites', async () => {
    const now = new Date(2026, 11, 2, 12);
    const skips: string[] = [];
    const item = (id: number) => ({
      pullRequestId: id, title: `PR ${id}`, status: ['active', 'completed', 'abandoned'][id % 3],
      creationDate: new Date(now.getTime() - id * 1000).toISOString(),
      repository: { id: 'repo', name: 'Repo' },
    });
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (url.pathname.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Premier' }, { id: 'p2', name: 'Interdit' }] });
      if (url.pathname === '/p2/_apis/git/pullrequests') return new Response(null, { status: 403 });
      expect(url.pathname).toBe('/p1/_apis/git/pullrequests');
      skips.push(url.searchParams.get('$skip')!);
      return json({ value: url.searchParams.get('$skip') === '0'
        ? Array.from({ length: 100 }, (_, i) => item(i + 1)) : [item(1), item(101)] });
    };
    const result = await getAzurePullRequestHistory(async () => 'Bearer test', fetchMock, now);
    expect(skips).toEqual(['0', '100']);
    expect(result.pullRequests).toHaveLength(101);
    expect(result.pullRequests.map((pr) => pr.id)).toEqual(Array.from({ length: 101 }, (_, i) => i + 1));
    expect(new Set(result.pullRequests.map((pr) => pr.status)).size).toBe(3);
    expect(result.pullRequests[0]?.url).toBe('https://fstq.visualstudio.com/p1/_git/repo/pullrequest/1');
    expect(result.errors).toEqual([{ project: 'Interdit', section: 'Historique PR', message: 'Azure DevOps : erreur HTTP 403' }]);
  });

  it('retourne le nom de l’identité Azure avec priorité au nom personnalisé', async () => {
    const fetchFor = (names: object): typeof fetch => async (input) =>
      new URL(String(input)).pathname.endsWith('/connectionData')
        ? json({ authenticatedUser: { id: userId, ...names } })
        : json({ value: [] });
    expect((await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ providerDisplayName: '  Camille Exemple  ' }))).displayName).toBe('Camille Exemple');
    expect((await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ customDisplayName: 'Camille', providerDisplayName: 'Camille Exemple' }))).displayName).toBe('Camille');
    expect((await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ customDisplayName: ' ', providerDisplayName: 'Camille Exemple' }))).displayName).toBe('Camille Exemple');
    expect((await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ displayName: 'Camille' }))).displayName).toBe('Camille');
    expect((await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ providerDisplayName: null }))).displayName).toBeUndefined();
    expect((await getAzureDashboard(async () => 'Bearer test-token', fetchFor({}))).displayName).toBeUndefined();
    const first = await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ displayName: 'Camille' }));
    const renamed = await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ displayName: 'Autre nom' }));
    const other = await getAzureDashboard(async () => 'Bearer test-token', fetchFor({ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }));
    expect(first.accountKey).toBe(renamed.accountKey);
    expect(other.accountKey).not.toBe(first.accountKey);
  });

  it('charge plusieurs projets en parallèle avec une limite et conserve leur ordre', async () => {
    const pending = new Map<string, () => void>();
    let active = 0;
    let maxActive = 0;
    const fetchMock: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `Projet ${i}` })) });
      if (path.endsWith('/wiql')) {
        const project = path.split('/')[1]!;
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => pending.set(project, resolve));
        active--;
        return new Response(null, { status: 403 });
      }
      if (path.endsWith('/pullrequests')) return json({ value: [] });
      throw new Error(`Unexpected request: ${path}`);
    };

    const resultPromise = getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    await vi.waitFor(() => expect(pending.size).toBe(4));
    pending.get('p3')!();
    await vi.waitFor(() => expect(pending.has('p4')).toBe(true));
    pending.get('p4')!();
    await vi.waitFor(() => expect(pending.has('p5')).toBe(true));
    for (const project of ['p0', 'p1', 'p2', 'p5']) pending.get(project)!();

    const result = await resultPromise;
    expect(maxActive).toBe(4);
    expect(result.errors.map((error) => error.project)).toEqual([
      'Projet 0', 'Projet 1', 'Projet 2', 'Projet 3', 'Projet 4', 'Projet 5',
    ]);
  });

  it('pagine les projets et les PR, et charge les elements par lots de 200', async () => {
    const batchSizes: number[] = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://fstq.visualstudio.com');
      expect(init?.headers).toHaveProperty('Authorization', 'Bearer test-token');
      if (url.pathname.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (url.pathname.endsWith('/projects')) {
        return url.searchParams.has('continuationToken')
          ? json({ value: [{ id: 'p2', name: 'Projet 2' }] })
          : json({ value: [{ id: 'p1', name: 'Projet 1' }] }, { 'x-ms-continuationtoken': 'next' });
      }
      if (url.pathname.includes('/wit/wiql')) {
        const body = JSON.parse(String(init?.body)) as { query: string };
        expect(body.query).toContain('[System.AssignedTo] = @Me');
        return json({ workItems: url.pathname.startsWith('/p1/') ? Array.from({ length: 201 }, (_, i) => ({ id: i + 1 })) : [] });
      }
      if (url.pathname.endsWith('/workitemsbatch')) {
        const body = JSON.parse(String(init?.body)) as { ids: number[]; fields: string[]; errorPolicy: string };
        batchSizes.push(body.ids.length);
        expect(body.errorPolicy).toBe('Fail');
        expect(body.fields).toContain('System.CreatedBy');
        return json({ value: body.ids.map((id) => ({
          id,
          fields: {
            'System.Title': `Item ${id}`,
            'System.State': 'Active',
            'System.WorkItemType': 'Task',
            'System.ChangedDate': '2026-11-20T00:00:00Z',
            ...(id === 1 ? { 'System.CreatedBy': { displayName: '  Camille Exemple  ' } }
              : id === 2 ? { 'System.CreatedBy': null } : {}),
          },
        })) });
      }
      if (url.pathname.endsWith('/pullrequests')) {
        expect(url.searchParams.get('searchCriteria.creatorId') ?? url.searchParams.get('searchCriteria.reviewerId')).toBe(userId);
        expect(url.searchParams.get('searchCriteria.status')).toBe('active');
        const count = url.pathname.startsWith('/p1/') && url.searchParams.get('$skip') === '0' ? 100 : 0;
        return json({ value: Array.from({ length: count }, (_, i) => ({
          pullRequestId: i + 1, title: `PR ${i + 1}`, repository: { id: 'repo', name: 'Repo' },
        })) });
      }
      if (url.pathname.includes('/threads')) {
        return json({
          value: [
            { id: 1, comments: [{ id: 1, commentType: 'text' }, { id: 2, commentType: 'system' }, { id: 3, commentType: 'text', isDeleted: true }] },
            { id: 2, comments: [{ id: 1, commentType: 'text' }] },
          ],
        });
      }
      if (url.pathname.endsWith('/statuses')) return json({ value: [] });
      if (url.pathname.endsWith('/policy/evaluations')) return json({ value: [] });
      if (url.pathname.endsWith('/build/builds')) return json({ value: [] });
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(batchSizes).toEqual([200, 1]);
    expect(result.workItems).toHaveLength(201);
    expect(result.pullRequests).toHaveLength(100);
    expect(result.errors).toEqual([]);
    expect(result.workItems[0]?.url).toBe('https://fstq.visualstudio.com/p1/_workitems/edit/1');
    expect(result.workItems[0]?.changedDate).toBe('2026-11-20T00:00:00Z');
    expect(result.workItems[0]?.createdBy).toBe('Camille Exemple');
    expect(result.workItems[1]?.createdBy).toBeUndefined();
    expect(result.workItems[2]?.createdBy).toBeUndefined();
    expect(result.pullRequests[0]?.url).toBe('https://fstq.visualstudio.com/p1/_git/repo/pullrequest/1');
    expect(result.pullRequests[0]?.commentCount).toBe(2);
    expect(result.pullRequests[0]?.commentIds).toEqual(['1:1', '2:1']);
  });

  it('charge les parents des tâches assignées sans ajouter ceux-ci aux éléments assignés', async () => {
    const calls: Array<{ ids: number[]; fields: string[]; errorPolicy: string }> = [];
    const fields = (title: string, type: string, parent?: number) => ({
      'System.Title': title,
      'System.State': 'Active',
      'System.WorkItemType': type,
      'System.ChangedDate': '2026-11-20T00:00:00Z',
      ...(parent ? { 'System.Parent': parent } : {}),
    });
    const fetchMock: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Projet 1' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [1, 2, 3, 4].map((id) => ({ id })) });
      if (path.endsWith('/pullrequests')) return json({ value: [] });
      if (path.endsWith('/1/updates')) return json({ value: [
        { rev: 7, fields: { 'System.ChangedDate': { newValue: '2026-11-20T00:00:00Z' },
          'Microsoft.VSTS.Scheduling.RemainingWork': { newValue: 0 } } },
      ] });
      if (path.endsWith('/workitemsbatch')) {
        const body = JSON.parse(String(init?.body)) as { ids: number[]; fields: string[]; errorPolicy: string };
        calls.push(body);
        if (body.errorPolicy === 'Fail') return json({ value: [
          { id: 1, rev: 7, fields: { ...fields('Sous-tâche', 'Task', 10),
            'Microsoft.VSTS.Scheduling.OriginalEstimate': 4,
            'Microsoft.VSTS.Scheduling.RemainingWork': 0,
            'Microsoft.VSTS.Scheduling.CompletedWork': 2 } },
          { id: 2, fields: fields('Autre sous-tâche', 'Task', 10) },
          { id: 3, fields: fields('Story', 'User Story', 99) },
          { id: 4, fields: fields('Parent inaccessible', 'Task', 11) },
        ] });
        return json({ value: [{ id: 10, fields: { ...fields('Parent', 'User Story'), 'System.TeamProject': 'Autre projet',
          'System.CreatedBy': { displayName: 'Analyste parent' } } }] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(calls[0]?.fields).toContain('System.Parent');
    expect(calls[1]?.fields).toContain('System.CreatedBy');
    expect(calls[1]?.ids).toEqual([10, 11]);
    expect(calls[1]?.errorPolicy).toBe('Omit');
    expect(result.workItems).toHaveLength(4);
    expect(result.workItems[0]?.parentId).toBe(10);
    expect(result.workItems[0]?.effort).toEqual({ revision: 7, originalEstimate: 4, remaining: 0, completed: 2, updatedAt: '2026-11-20T00:00:00Z' });
    expect(calls[0]?.fields).toContain('Microsoft.VSTS.Scheduling.RemainingWork');
    expect(result.contextParents).toHaveLength(1);
    expect(result.contextParents[0]).toMatchObject({
      id: 10,
      project: 'Autre projet',
      createdBy: 'Analyste parent',
      url: 'https://fstq.visualstudio.com/Autre%20projet/_workitems/edit/10',
    });
    expect(result.errors).toEqual([{ project: 'Projet 1', section: 'Parents des tâches', message: 'Parents inaccessibles ou incomplets : 11' }]);
  });

  it('retrouve la dernière modification des heures dans les pages d’historique, sans confondre avec une autre modification', async () => {
      const calls: string[] = [];
      const fetchMock: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        const path = url.pathname;
        if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
        if (path.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
        if (path.endsWith('/wiql')) return json({ workItems: [1, 2, 3].map((id) => ({ id })) });
        if (path.endsWith('/pullrequests')) return json({ value: [] });
        if (path.endsWith('/workitemsbatch')) {
          const body = JSON.parse(String(init?.body)) as { errorPolicy: string };
          if (body.errorPolicy === 'Omit') return json({ value: [{ id: 9, fields: {
            'System.Title': 'Parent', 'System.State': 'Active', 'System.WorkItemType': 'User Story',
            'System.ChangedDate': '2026-12-02T00:00:00Z', 'System.TeamProject': 'Projet',
          } }] });
          return json({ value: [1, 2, 3].map((id) => ({ id, rev: 3, fields: {
            'System.Title': `Sous-tâche ${id}`, 'System.State': 'Active', 'System.WorkItemType': 'Task',
            'System.ChangedDate': '2026-12-02T00:00:00Z', 'System.Parent': 9,
            ...(id !== 3 ? { 'Microsoft.VSTS.Scheduling.CompletedWork': 0 } : {}),
          } })) });
        }
        if (path.endsWith('/updates')) {
          calls.push(`${path}:${url.searchParams.get('$skip')}`);
          if (path.includes('/2/')) return new Response(null, { status: 403 });
          if (url.searchParams.get('$skip') === '0') return json({ value: [
            { rev: 1, fields: { 'System.ChangedDate': { newValue: '2026-11-29T00:00:00Z' },
              'Microsoft.VSTS.Scheduling.CompletedWork': { newValue: 0 } } },
            { rev: 2, fields: { 'System.ChangedDate': { newValue: '2026-12-01T00:00:00Z' },
              'Microsoft.VSTS.Scheduling.RemainingWork': { newValue: 3 } } },
          ] });
          return json({ value: [{ rev: 3, fields: { 'System.ChangedDate': { newValue: '2026-12-02T00:00:00Z' }, 'System.Title': { newValue: 'Autre titre' } } }] });
        }
        throw new Error(`Unexpected request: ${path}`);
      };
      const result = await getAzureDashboard(async () => 'Bearer test', fetchMock);
      expect(result.workItems[0]?.effort?.updatedAt).toBe('2026-12-01T00:00:00Z');
      expect(result.workItems[1]?.effort?.updatedAt).toBeNull();
      expect(result.workItems[2]?.effort?.updatedAt).toBeUndefined();
      expect(calls).toContain('/p/_apis/wit/workitems/1/updates:2');
      expect(calls.some((path) => path.includes('/3/'))).toBe(false);
      expect(result.errors).toContainEqual({ project: 'Projet', section: 'Historique des heures', message: '#2 : Azure DevOps : erreur HTTP 403' });
  });

  it('conserve les tâches assignées si le chargement de leurs parents échoue', async () => {
    const fetchMock: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Projet 1' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [{ id: 1 }] });
      if (path.endsWith('/pullrequests')) return json({ value: [] });
      if (path.endsWith('/workitemsbatch')) {
        const body = JSON.parse(String(init?.body)) as { errorPolicy: string };
        if (body.errorPolicy === 'Omit') return new Response(null, { status: 403 });
        return json({ value: [{ id: 1, fields: {
          'System.Title': 'Tâche', 'System.State': 'Active', 'System.WorkItemType': 'Task',
          'System.ChangedDate': '2026-11-20T00:00:00Z', 'System.Parent': 10,
        } }] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(result.workItems[0]?.parentId).toBe(10);
    expect(result.contextParents).toEqual([]);
    expect(result.errors).toEqual([{ project: 'Projet 1', section: 'Parents des tâches', message: 'Azure DevOps : erreur HTTP 403' }]);
  });

  it('signale les threads inaccessibles sans perdre la PR ni valider un faux état de lecture', async () => {
    const fetchMock: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Projet 1' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [] });
      if (path.endsWith('/pullrequests')) {
        return json({ value: [{ pullRequestId: 1, title: 'PR', repository: { id: 'repo', name: 'Repo' } }] });
      }
      if (path.includes('/threads')) return new Response(null, { status: 500 });
      if (path.endsWith('/statuses')) return json({ value: [] });
      if (path.endsWith('/policy/evaluations')) return json({ value: [] });
      if (path.endsWith('/build/builds')) return json({ value: [] });
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(result.pullRequests).toHaveLength(1);
    expect(result.pullRequests[0]?.commentCount).toBe(0);
    expect(result.pullRequests[0]?.commentsAvailable).toBe(false);
    expect(result.errors).toEqual([{ project: 'Projet 1', section: 'Commentaires PR', message: '!1 : Azure DevOps : erreur HTTP 500' }]);
  });

  it('affiche les erreurs par section sans perdre les autres resultats', async () => {
    const fetchMock: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Projet 1' }] });
      if (path.endsWith('/wiql')) return new Response(null, { status: 403 });
      if (path.endsWith('/threads')) return json({ value: [] });
      if (path.endsWith('/statuses')) return json({ value: [] });
      if (path.endsWith('/policy/evaluations')) return json({ value: [] });
      if (path.endsWith('/build/builds')) return json({ value: [] });
      if (path.endsWith('/pullrequests')) return json({ value: [
        { pullRequestId: 7, title: 'PR', repository: { id: 'repo', name: 'Repo' } },
      ] });
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(result.pullRequests).toHaveLength(1);
    expect(result.errors).toEqual([{ project: 'Projet 1', section: 'Elements de travail', message: 'Azure DevOps : erreur HTTP 403' }]);
  });

  it('inclut les PR assignées à la personne et expose les statuts de validation', async () => {
    const queries: URLSearchParams[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (url.pathname.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      if (url.pathname.endsWith('/wiql')) return json({ workItems: [] });
      if (url.pathname.endsWith('/pullrequests')) {
        queries.push(url.searchParams);
        if (url.searchParams.has('searchCriteria.creatorId')) return json({ value: [] });
        return json({ value: [{
          pullRequestId: 88,
          title: 'PR à réviser',
          repository: { id: 'repo', name: 'Dépôt' },
          reviewers: [{ id: userId, vote: 0 }, { id: 'reviewer-2', vote: 10 }],
          mergeStatus: 'queued',
        }] });
      }
      if (url.pathname.endsWith('/threads')) return json({ value: [
        { id: 8, status: 'active', comments: [{ id: 1, commentType: 'text' }] },
      ] });
      if (url.pathname.endsWith('/statuses')) return json({ value: [
        { id: 1, state: 'failed', context: { name: 'Build CI' }, iterationId: 1, updatedDate: '2026-12-01T10:00:00Z' },
        { id: 3, state: 'succeeded', context: { name: 'Build CI' }, iterationId: 2, updatedDate: '2026-12-01T11:00:00Z' },
        { state: 'pending', context: { name: 'Analyse qualité' } },
        { id: 4, state: 'succeeded', context: { name: 'Sécurité' }, iterationId: 1 },
        { id: 5, context: { name: 'Sécurité' }, iterationId: 2 },
        { id: 6, state: null, context: { name: 'Vérification externe' } },
      ] });
      if (url.pathname.endsWith('/policy/evaluations')) {
        expect(url.searchParams.get('artifactId')).toBe('vstfs:///CodeReview/CodeReviewId/p/88');
        return json({ value: [{ status: 'running', configuration: { isBlocking: true } }] });
      }
      if (url.pathname.endsWith('/build/builds')) return json({ value: [] });
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test', fetchMock);
    expect(queries.map((query) => query.has('searchCriteria.reviewerId'))).toEqual([false, true]);
    expect(result.pullRequests).toMatchObject([{
      id: 88,
      createdByMe: false,
      reviewRequested: true,
      reviewerVote: 0,
      reviewerVotes: { approved: 1, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 1 },
      commentCount: 1,
      unresolvedThreadsAvailable: true,
      unresolvedThreadCount: 1,
      mergeStatus: 'queued',
      policyStatus: 'pending',
      checksAvailable: true,
      checks: [
        { name: 'Build CI', state: 'succeeded' },
        { name: 'Analyse qualité', state: 'pending' },
        { name: 'Sécurité', state: 'unknown' },
        { name: 'Vérification externe', state: 'unknown' },
      ],
    }]);
    expect(result.errors).toEqual([]);
  });

  it('compte les discussions Azure actives et évalue les politiques obligatoires sans masquer les erreurs', async () => {
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [] });
      if (path.endsWith('/pullrequests')) return json({ value: url.searchParams.has('searchCriteria.creatorId')
        ? Array.from({ length: 5 }, (_, i) => ({
          pullRequestId: i + 1, title: `PR ${i + 1}`, repository: { id: 'repo', name: 'Repo' },
          mergeStatus: 'succeeded', isDraft: false,
        })) : [] });
      if (path.endsWith('/statuses')) return json({ value: [] });
      if (path.endsWith('/build/builds')) return json({ value: [] });
      if (path.endsWith('/threads')) {
        const id = Number(path.split('/').at(-2));
        if (id === 2) return json({ value: [{ status: 'unknown', comments: [{ id: 1, commentType: 'text' }] }] });
        return json({ value: [
          { id: 1, status: 'active', comments: [{ id: 1, commentType: 'text' }, { id: 2, commentType: 'text' }] },
          { id: 2, status: 'pending', comments: [{ id: 1, commentType: 'text' }] },
          ...['fixed', 'wontFix', 'closed', 'byDesign'].map((status, i) => ({ id: i + 3, status, comments: [{ id: 1, commentType: 'text' }] })),
          { status: 'active', comments: [{ commentType: 'system' }] },
          { status: 'active', isDeleted: true, comments: [{ commentType: 'text' }] },
          { status: 'active', comments: [{ commentType: 'text', isDeleted: true }] },
        ] });
      }
      if (path.endsWith('/policy/evaluations')) {
        const id = Number(url.searchParams.get('artifactId')?.split('/').at(-1));
        if (id === 4) return new Response(null, { status: 403 });
        if (id === 5) {
          return json({ value: url.searchParams.get('$skip') === '0'
            ? Array.from({ length: 100 }, () => ({ status: 'approved', configuration: { isBlocking: true } }))
            : [{ status: 'rejected', configuration: { isBlocking: true } }] });
        }
        return json({ value: [
          { status: 'rejected', configuration: { isBlocking: false } },
          { status: id === 2 ? 'rejected' : id === 3 ? 'queued' : 'approved', configuration: { isBlocking: true, ...(id === 2 ? { type: { id: 'C6A1889D-B943-4856-B76F-9E46BB6B0DF2' } } : {}) } },
        ] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test', fetchMock);
    expect(result.pullRequests.map((pr) => pr.policyStatus)).toEqual(['approved', 'blocked', 'pending', undefined, 'blocked']);
    expect(result.pullRequests.map((pr) => pr.policyBlockers)).toEqual([
      [], [{ kind: 'comments', status: 'blocked' }], [{ kind: 'other', status: 'pending' }], undefined, [{ kind: 'other', status: 'blocked' }],
    ]);
    expect(result.pullRequests[0]).toMatchObject({ commentCount: 7, unresolvedThreadsAvailable: true, unresolvedThreadCount: 2, isDraft: false });
    expect(result.pullRequests[1]?.unresolvedThreadsAvailable).toBe(false);
    expect(result.pullRequests[1]?.unresolvedThreadCount).toBeUndefined();
    expect(result.errors).toContainEqual({ project: 'Projet', section: 'Politiques PR', message: '!4 : Azure DevOps : erreur HTTP 403' });
  });

  it('expose les approbations exigées par la politique de réviseurs et mes discussions ouvertes', async () => {
    const reviewersPolicy = (minimumApproverCount: number, creatorVoteCounts: boolean, extra: object = {}) => ({
      status: 'running',
      configuration: { isBlocking: true, type: { id: 'FA4E907D-C16B-4A4C-9DFA-4906E5D171DD' }, settings: { minimumApproverCount, creatorVoteCounts }, ...extra },
    });
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [] });
      if (path.endsWith('/pullrequests')) return json({ value: url.searchParams.has('searchCriteria.creatorId') ? [] : [1, 2].map((id) => ({
        pullRequestId: id, title: `PR ${id}`, repository: { id: 'repo', name: 'Repo' }, createdBy: { id: 'author' },
        reviewers: [{ id: 'author', vote: 10 }, { id: 'r1', vote: 5 }, { id: 'r2', vote: -5 }, { id: userId, vote: 0 }],
      })) });
      if (path.endsWith('/statuses') || path.endsWith('/build/builds')) return json({ value: [] });
      if (path.endsWith('/threads')) return json({ value: [
        { id: 1, status: 'active', comments: [{ id: 1, commentType: 'text', author: { id: userId.toUpperCase() } }, { id: 2, commentType: 'text', author: { id: 'author' } }] },
        { id: 2, status: 'fixed', comments: [{ id: 1, commentType: 'text', author: { id: userId } }] },
        { id: 3, status: 'active', comments: [{ id: 1, commentType: 'text', author: { id: 'r1' } }, { id: 2, commentType: 'text', author: { id: userId } }] },
      ] });
      if (path.endsWith('/policy/evaluations')) {
        const id = Number(url.searchParams.get('artifactId')?.split('/').at(-1));
        return json({ value: id === 1
          ? [reviewersPolicy(2, false), reviewersPolicy(4, true, { isEnabled: false }), reviewersPolicy(3, true, { isBlocking: false })]
          : [{ status: 'approved', configuration: { isBlocking: true, type: { id: 'other' } } }] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test', fetchMock);
    expect(result.pullRequests[0]).toMatchObject({ approvalCount: 1, requiredApprovals: 2, myOpenThreadCount: 1, unresolvedThreadCount: 2 });
    expect(result.pullRequests[1]).toMatchObject({ approvalCount: 2, myOpenThreadCount: 1 });
    expect(result.pullRequests[1]?.requiredApprovals).toBeUndefined();
  });

  it('transmet les noms et règles distinctes des réviseurs obligatoires depuis les réponses existantes', async () => {
    const requiredType = 'fd2167ab-b0be-447a-8ec8-39368250530e';
    const rule = (id: string, minimumApproverCount = 1, status = 'rejected') => ({
      status, configuration: { isBlocking: true, type: { id: requiredType },
        settings: { minimumApproverCount, requiredReviewerIds: [id] } },
    });
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [] });
      if (path.endsWith('/pullrequests')) return json({ value: url.searchParams.has('searchCriteria.creatorId') ? [1, 2].map((id) => ({
        pullRequestId: id, title: `PR ${id}`, repository: { id: 'repo', name: 'Repo' }, createdBy: { id: 'author' },
        reviewers: id === 1 ? [
          { id: 'group', displayName: 'Groupe Alpha', isRequired: true, isContainer: true, vote: 0 },
          { id: 'optional', displayName: 'Optionnel', isRequired: false, isContainer: false, vote: 0 },
        ] : [
          { id: 'author', displayName: 'Auteur', isRequired: true, isContainer: false, vote: 10 },
          { id: 'person', displayName: 'Marie', isRequired: true, isContainer: false, vote: 5 },
          { id: 'unknown', isRequired: true, vote: 0 },
          { id: 'optional', displayName: 'Optionnel', vote: 0 },
        ],
      })) : [] });
      if (path.endsWith('/statuses') || path.endsWith('/build/builds')) return json({ value: [] });
      if (path.endsWith('/threads')) return json({ value: [{ id: 1, status: 'active', comments: [{ id: 1, commentType: 'text' }] }] });
      if (path.endsWith('/policy/evaluations')) {
        const id = Number(url.searchParams.get('artifactId')?.split('/').at(-1));
        const minimum = { status: 'rejected', configuration: { isBlocking: true,
          type: { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd' }, settings: { minimumApproverCount: 1, creatorVoteCounts: false } } };
        return json({ value: id === 1 ? [minimum, rule('group'),
          { status: 'rejected', configuration: { isBlocking: true, type: { id: 'c6a1889d-b943-4856-b76f-9e46bb6b0df2' } } },
          { status: 'rejected', configuration: { isBlocking: true, type: { id: '40e92b44-2fe1-4dd6-b3d8-74a9c21d0c6e' } } },
        ] : [minimum, rule('person'), rule('unknown', 2, 'running'), rule('author', 1, 'approved')] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    const result = await getAzureDashboard(async () => 'Bearer test', fetchMock);
    expect(result.pullRequests[0]).toMatchObject({
      approvalCount: 0, requiredApprovals: 1, unresolvedThreadCount: 1,
      requiredReviewers: [{ id: 'group', displayName: 'Groupe Alpha', isContainer: true, vote: 0 }],
      requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['group'] }],
      policyBlockers: [{ kind: 'approvals', status: 'blocked' }, { kind: 'requiredReviewers', status: 'blocked' },
        { kind: 'comments', status: 'blocked' }, { kind: 'workItems', status: 'blocked' }],
    });
    expect(result.pullRequests[1]).toMatchObject({
      approvalCount: 1,
      requiredReviewers: [{ id: 'author', displayName: 'Auteur', isContainer: false, vote: 10 },
        { id: 'person', displayName: 'Marie', isContainer: false, vote: 5 }, { id: 'unknown', vote: 0 }],
      requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['person'] },
        { minimumApproverCount: 2, requiredReviewerIds: ['unknown'] }],
    });
    expect(result.errors).toEqual([]);
  });

  it('charge la dernière exécution de chaque pipeline PR, ses révisions et les erreurs partielles', async () => {
    const queries: URLSearchParams[] = [];
    const build = (id: number, definition: number, status: string, result: string | null, sourceVersion: string | null) => ({
      id, definition: { id: definition, name: `Pipeline ${definition}` }, status, result, sourceVersion,
    });
    const fetchMock: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p', name: 'Projet' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [] });
      if (path.endsWith('/pullrequests')) return json({ value: url.searchParams.has('searchCriteria.creatorId')
        ? [1, 2, 3, 4].map((id) => ({
          pullRequestId: id, title: `PR ${id}`, repository: { id: 'repo', name: 'Repo' },
          mergeStatus: id === 4 ? 'queued' : 'succeeded', lastMergeCommit: { commitId: 'ABC' },
        })) : [] });
      if (path.endsWith('/threads') || path.endsWith('/statuses') || path.endsWith('/policy/evaluations')) return json({ value: [] });
      if (path.endsWith('/build/builds')) {
        queries.push(url.searchParams);
        expect(url.searchParams.get('repositoryId')).toBe('repo');
        expect(url.searchParams.get('repositoryType')).toBe('TfsGit');
        expect(url.searchParams.get('queryOrder')).toBe('queueTimeDescending');
        expect(url.searchParams.get('maxBuildsPerDefinition')).toBe('1');
        const branch = url.searchParams.get('branchName');
        if (branch === 'refs/pull/2/merge') return json({ value: [] });
        if (branch === 'refs/pull/3/merge') return new Response(null, { status: 403 });
        if (branch === 'refs/pull/4/merge') return json({ value: [build(14, 7, 'completed', 'succeeded', 'abc')] });
        expect(branch).toBe('refs/pull/1/merge');
        if (url.searchParams.has('continuationToken')) return json({ value: [
          build(1, 1, 'completed', 'succeeded', 'abc'),
          build(5, 5, 'completed', 'partiallySucceeded', 'abc'),
          build(6, 6, 'completed', 'succeeded', null),
        ] });
        return json({ value: [
          build(10, 1, 'completed', 'failed', 'abc'),
          build(11, 2, 'inProgress', null, 'abc'),
          build(12, 3, 'completed', 'succeeded', 'old'),
          build(13, 4, 'completed', 'canceled', 'abc'),
        ] }, { 'x-ms-continuationtoken': 'next' });
      }
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test', fetchMock);
    expect(queries.filter((query) => query.get('branchName') === 'refs/pull/1/merge')).toHaveLength(2);
    expect(result.pullRequests[0]).toMatchObject({ pipelinesAvailable: true, pipelines: [
      { name: 'Pipeline 1', status: 'failed', freshness: 'current', url: 'https://fstq.visualstudio.com/p/_build/results?buildId=10' },
      { name: 'Pipeline 2', status: 'pending', freshness: 'current' },
      { name: 'Pipeline 3', status: 'succeeded', freshness: 'outdated' },
      { name: 'Pipeline 4', status: 'canceled', freshness: 'current' },
      { name: 'Pipeline 5', status: 'partiallySucceeded', freshness: 'current' },
      { name: 'Pipeline 6', status: 'succeeded', freshness: 'unknown' },
    ] });
    expect(result.pullRequests[1]).toMatchObject({ pipelinesAvailable: true, pipelines: [] });
    expect(result.pullRequests[2]).toMatchObject({ pipelinesAvailable: false });
    expect(result.pullRequests[3]).toMatchObject({ pipelinesAvailable: true, pipelines: [{ status: 'succeeded', freshness: 'unknown' }] });
    expect(result.errors).toEqual([{ project: 'Projet', section: 'Pipelines PR', message: '!3 : Azure DevOps : erreur HTTP 403' }]);
  });

  it('transmet la méthode Basic choisie pour un PAT à Azure DevOps', async () => {
    const fetchMock: typeof fetch = async (input, init) => {
      expect(init?.headers).toHaveProperty('Authorization', 'Basic test-value');
      return new URL(String(input)).pathname.endsWith('/connectionData')
        ? json({ authenticatedUser: { id: userId } })
        : json({ value: [] });
    };
    const result = await getAzureDashboard(async () => 'Basic test-value', fetchMock);
    expect(result.errors).toEqual([]);
  });
});
