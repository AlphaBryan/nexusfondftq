import { describe, expect, it, vi } from 'vitest';
import { createAzureSubtask } from './azure-subtask.js';

const userId = 'c0d0e0f0-1234-4567-8123-123456789abc';
const identity = { authenticatedUser: { id: userId, properties: { Account: { $value: 'test@example.com' } } } };
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
const parent = { id: 10, fields: {
  'System.TeamProject': 'Projet démo', 'System.AreaPath': 'Projet démo\\Équipe', 'System.IterationPath': 'Projet démo\\Sprint',
} };

describe('création de sous-tâche Azure DevOps', () => {
  it('crée une tâche liée, dans le projet et l’itération du parent, assignée à l’identité connectée', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(parent))
      .mockResolvedValueOnce(json(identity))
      .mockResolvedValueOnce(json({ id: 101, fields: { 'System.AssignedTo': { id: userId } } }, 201));
    const result = await createAzureSubtask(10, 'Projet démo', { title: '  Test  ', assignToMe: true }, async () => 'Bearer fictif', request);
    expect(result).toEqual({ id: 101, url: 'https://fstq.visualstudio.com/Projet%20d%C3%A9mo/_workitems/edit/101', assignmentConfirmed: true });
    const [url, options] = request.mock.calls[2]!;
    expect(String(url)).toBe('https://fstq.visualstudio.com/Projet%20d%C3%A9mo/_apis/wit/workitems/$Task?api-version=7.1');
    expect(options).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fictif', 'Content-Type': 'application/json-patch+json' } });
    expect(JSON.parse(String(options?.body))).toEqual([
      { op: 'add', path: '/fields/System.Title', value: 'Test' },
      { op: 'add', path: '/fields/System.AreaPath', value: 'Projet démo\\Équipe' },
      { op: 'add', path: '/fields/System.IterationPath', value: 'Projet démo\\Sprint' },
      { op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://fstq.visualstudio.com/_apis/wit/workitems/10' } },
      { op: 'add', path: '/fields/System.AssignedTo', value: 'test@example.com' },
    ]);
  });

  it('permet une sous-tâche non assignée sans rechercher d’identité', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(parent)).mockResolvedValueOnce(json({ id: 102 }, 201));
    await createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: false }, async () => 'Bearer fictif', request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(String(request.mock.calls[1]![1]?.body)).not.toContain('System.AssignedTo');
    expect(String(request.mock.calls[1]![1]?.body)).not.toContain('Microsoft.VSTS.Scheduling.');
  });

  it.each([2.5, 0])('initialise les heures Azure à la création avec une estimation de %s h', async (estimate) => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(parent)).mockResolvedValueOnce(json({ id: 102 }, 201));
    await createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: false, originalEstimate: estimate }, async () => 'Bearer fictif', request);
    const operations = JSON.parse(String(request.mock.calls[1]![1]?.body)) as Array<{ path: string; value: unknown }>;
    expect(operations.filter((operation) => operation.path.includes('Microsoft.VSTS.Scheduling.'))).toEqual([
      { op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.OriginalEstimate', value: estimate },
      { op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.RemainingWork', value: estimate },
      { op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.CompletedWork', value: 0 },
    ]);
  });

  it.each([-1, Infinity, NaN])('refuse une estimation invalide (%s) avant tout appel Azure', async (estimate) => {
    const request = vi.fn<typeof fetch>();
    await expect(createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: false, originalEstimate: estimate }, async () => 'Bearer fictif', request))
      .rejects.toThrow('Sous-tâche invalide');
    expect(request).not.toHaveBeenCalled();
  });

  it('refuse un parent dans un autre projet sans envoyer de création', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(parent));
    await expect(createAzureSubtask(10, 'Autre', { title: 'Test', assignToMe: true }, async () => 'Bearer fictif', request))
      .rejects.toThrow('ne correspond plus');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('signale explicitement une création dont le résultat est inconnu sans réessayer', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(parent)).mockRejectedValueOnce(new Error('réseau'));
    await expect(createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: false }, async () => 'Bearer fictif', request))
      .rejects.toThrow('peut-être été créée');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('relit la tâche quand la réponse de création ne confirme pas l’assignation', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(parent))
      .mockResolvedValueOnce(json(identity))
      .mockResolvedValueOnce(json({ id: 101, fields: { 'System.AssignedTo': { id: null } } }, 201))
      .mockResolvedValueOnce(json({ id: 101, fields: { 'System.AssignedTo': { id: userId.toUpperCase() } } }));
    const result = await createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: true }, async () => 'Bearer fictif', request);
    expect(result.assignmentConfirmed).toBe(true);
    expect(String(request.mock.calls[3]![0])).toContain('/workitems/101?fields=System.AssignedTo');
  });

  it('signale une tâche réellement non assignée après vérification', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(parent))
      .mockResolvedValueOnce(json(identity))
      .mockResolvedValueOnce(json({ id: 101 }, 201))
      .mockResolvedValueOnce(json({ id: 101, fields: {} }));
    const result = await createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: true }, async () => 'Bearer fictif', request);
    expect(result.assignmentConfirmed).toBe(false);
  });

  it('ne confirme pas l’assignation si la vérification échoue, sans recréer la tâche', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(parent))
      .mockResolvedValueOnce(json(identity))
      .mockResolvedValueOnce(json({ id: 101 }, 201))
      .mockRejectedValueOnce(new Error('réseau'));
    const result = await createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: true }, async () => 'Bearer fictif', request);
    expect(result.assignmentConfirmed).toBeNull();
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it('refuse la création assignée si le compte Azure est indisponible', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(parent))
      .mockResolvedValueOnce(json({ authenticatedUser: { id: userId } }));
    await expect(createAzureSubtask(10, 'Projet démo', { title: 'Test', assignToMe: true }, async () => 'Bearer fictif', request))
      .rejects.toThrow('Identité Azure DevOps indisponible');
    expect(request).toHaveBeenCalledTimes(2);
  });
});
