import { describe, expect, it, vi } from 'vitest';
import { getAzureDashboard } from './azure-devops.js';

const userId = '12345678-1234-1234-1234-123456789abc';
const json = (body: object, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } });

describe('Azure DevOps dashboard', () => {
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
        const body = JSON.parse(String(init?.body)) as { ids: number[]; errorPolicy: string };
        batchSizes.push(body.ids.length);
        expect(body.errorPolicy).toBe('Fail');
        return json({ value: body.ids.map((id) => ({
          id,
          fields: {
            'System.Title': `Item ${id}`,
            'System.State': 'Active',
            'System.WorkItemType': 'Task',
            'System.ChangedDate': '2026-11-20T00:00:00Z',
          },
        })) });
      }
      if (url.pathname.endsWith('/pullrequests')) {
        expect(url.searchParams.get('searchCriteria.creatorId')).toBe(userId);
        expect(url.searchParams.get('searchCriteria.status')).toBe('active');
        const count = url.pathname.startsWith('/p1/') && url.searchParams.get('$skip') === '0' ? 100 : 0;
        return json({ value: Array.from({ length: count }, (_, i) => ({
          pullRequestId: i + 1, title: `PR ${i + 1}`, repository: { id: 'repo', name: 'Repo' },
        })) });
      }
      if (url.pathname.includes('/threads')) {
        return json({
          value: [
            { comments: [{ commentType: 'text' }, { commentType: 'system' }, { commentType: 'text', isDeleted: true }] },
            { comments: [{ commentType: 'text' }] },
          ],
        });
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(batchSizes).toEqual([200, 1]);
    expect(result.workItems).toHaveLength(201);
    expect(result.pullRequests).toHaveLength(100);
    expect(result.errors).toEqual([]);
    expect(result.workItems[0]?.url).toBe('https://fstq.visualstudio.com/p1/_workitems/edit/1');
    expect(result.workItems[0]?.changedDate).toBe('2026-11-20T00:00:00Z');
    expect(result.pullRequests[0]?.url).toBe('https://fstq.visualstudio.com/p1/_git/repo/pullrequest/1');
    expect(result.pullRequests[0]?.commentCount).toBe(2);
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
      if (path.endsWith('/workitemsbatch')) {
        const body = JSON.parse(String(init?.body)) as { ids: number[]; fields: string[]; errorPolicy: string };
        calls.push(body);
        if (body.errorPolicy === 'Fail') return json({ value: [
          { id: 1, fields: fields('Sous-tâche', 'Task', 10) },
          { id: 2, fields: fields('Autre sous-tâche', 'Task', 10) },
          { id: 3, fields: fields('Story', 'User Story', 99) },
          { id: 4, fields: fields('Parent inaccessible', 'Task', 11) },
        ] });
        return json({ value: [{ id: 10, fields: { ...fields('Parent', 'User Story'), 'System.TeamProject': 'Autre projet' } }] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(calls[0]?.fields).toContain('System.Parent');
    expect(calls[1]?.ids).toEqual([10, 11]);
    expect(calls[1]?.errorPolicy).toBe('Omit');
    expect(result.workItems).toHaveLength(4);
    expect(result.workItems[0]?.parentId).toBe(10);
    expect(result.contextParents).toHaveLength(1);
    expect(result.contextParents[0]).toMatchObject({
      id: 10,
      project: 'Autre projet',
      url: 'https://fstq.visualstudio.com/Autre%20projet/_workitems/edit/10',
    });
    expect(result.errors).toEqual([{ project: 'Projet 1', section: 'Parents des tâches', message: 'Parents inaccessibles ou incomplets : 11' }]);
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

  it('ignore les threads inaccessibles plutot que de faire echouer tout le tableau de bord', async () => {
    const fetchMock: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Projet 1' }] });
      if (path.endsWith('/wiql')) return json({ workItems: [] });
      if (path.endsWith('/pullrequests')) {
        return json({ value: [{ pullRequestId: 1, title: 'PR', repository: { id: 'repo', name: 'Repo' } }] });
      }
      if (path.includes('/threads')) return new Response(null, { status: 500 });
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(result.pullRequests).toHaveLength(1);
    expect(result.pullRequests[0]?.commentCount).toBe(0);
    expect(result.errors).toEqual([]);
  });

  it('affiche les erreurs par section sans perdre les autres resultats', async () => {
    const fetchMock: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/connectionData')) return json({ authenticatedUser: { id: userId } });
      if (path.endsWith('/projects')) return json({ value: [{ id: 'p1', name: 'Projet 1' }] });
      if (path.endsWith('/wiql')) return new Response(null, { status: 403 });
      if (path.endsWith('/pullrequests')) return json({ value: [
        { pullRequestId: 7, title: 'PR', repository: { id: 'repo', name: 'Repo' } },
      ] });
      throw new Error(`Unexpected request: ${path}`);
    };

    const result = await getAzureDashboard(async () => 'Bearer test-token', fetchMock);
    expect(result.pullRequests).toHaveLength(1);
    expect(result.errors).toEqual([{ project: 'Projet 1', section: 'Elements de travail', message: 'Azure DevOps : erreur HTTP 403' }]);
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
