import { describe, expect, it } from 'vitest';
import { getAzureDashboard } from './azure-devops.js';

const userId = '12345678-1234-1234-1234-123456789abc';
const json = (body: object, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } });

describe('Azure DevOps dashboard', () => {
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
