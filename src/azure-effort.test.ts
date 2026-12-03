import { describe, expect, it, vi } from 'vitest';
import { AzureEffortError, updateAzureEffort } from './azure-effort.js';

const original = 'Microsoft.VSTS.Scheduling.OriginalEstimate';
const remaining = 'Microsoft.VSTS.Scheduling.RemainingWork';
const completed = 'Microsoft.VSTS.Scheduling.CompletedWork';
const item = (rev = 5, extra = {}) => ({
  id: 101, rev, fields: {
    'System.WorkItemType': 'Task', 'System.Parent': 10,
    [original]: 8, [remaining]: 5, [completed]: 3, ...extra,
  },
});
const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });

describe('heures Azure DevOps', () => {
  it('modifie uniquement les champs demandés avec une protection de révision', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(item()))
      .mockResolvedValueOnce(json(item(6, { [original]: 10, [completed]: undefined, 'System.ChangedDate': '2026-12-02T00:00:00Z' })));
    const result = await updateAzureEffort(101, 5, { originalEstimate: 10, completed: null }, async () => 'Bearer test', request);
    expect(result).toEqual({ revision: 6, originalEstimate: 10, remaining: 5, completed: null, updatedAt: '2026-12-02T00:00:00Z' });
    const [url, options] = request.mock.calls[1]!;
    expect(String(url)).toBe('https://fstq.visualstudio.com/_apis/wit/workitems/101?api-version=7.1');
    expect(options).toMatchObject({
      method: 'PATCH', redirect: 'error',
      headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json-patch+json' },
    });
    expect(JSON.parse(String(options?.body))).toEqual([
      { op: 'test', path: '/rev', value: 5 },
      { op: 'add', path: `/fields/${original}`, value: 10 },
      { op: 'remove', path: `/fields/${completed}` },
    ]);
  });

  it('refuse une révision périmée ou un élément qui n’est pas une sous-tâche', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(item(6)));
    await expect(updateAzureEffort(101, 5, { remaining: 2 }, async () => 'Bearer test', request))
      .rejects.toMatchObject({ status: 409 });
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce(json(item(5, { 'System.Parent': undefined })));
    await expect(updateAzureEffort(101, 5, { remaining: 2 }, async () => 'Bearer test', request))
      .rejects.toMatchObject({ status: 409 });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('évite une écriture sans changement et signale les refus Azure', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(item()));
    await expect(updateAzureEffort(101, 5, { remaining: 5 }, async () => 'Bearer test', request))
      .resolves.toMatchObject({ revision: 5, remaining: 5 });
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce(json(item())).mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(updateAzureEffort(101, 5, { remaining: 0 }, async () => 'Bearer test', request))
      .rejects.toThrow('permissions');
    await expect(updateAzureEffort(101, 5, { completed: -1 }, async () => 'Bearer test', request))
      .rejects.toBeInstanceOf(AzureEffortError);
  });

  it('indique que le résultat est incertain si la réponse à une écriture est perdue', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(item())).mockRejectedValueOnce(new Error('timeout'));
    await expect(updateAzureEffort(101, 5, { remaining: 2 }, async () => 'Bearer test', request))
      .rejects.toThrow('peut-être été enregistrée');
  });
});
