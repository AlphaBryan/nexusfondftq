import { describe, expect, it, vi } from 'vitest';
import { getLinkedPullRequests } from './linked-pull-requests.js';

const project = '11111111-1111-4111-8111-111111111111';
const repo = '22222222-2222-4222-8222-222222222222';
const otherProject = '33333333-3333-4333-8333-333333333333';
const link = (p: string, r: string, id: string) => `vstfs:///Git/PullRequestId/${p}%2F${r}%2F${id}`;
const auth = async () => 'Basic local-fixture';

describe('PR liées aux éléments Azure', () => {
  it('résout les ArtifactLink dédupliqués, tous états et projets, sans suivre leurs URL', async () => {
    const calls: string[] = [];
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input); calls.push(url);
      expect(init?.method).toBe('GET');
      expect(init?.redirect).toBe('error');
      if (url.includes('/wit/workitems/42?')) return Response.json({ id: 42, relations: [
        { rel: 'ArtifactLink', url: link(project, repo, '7') },
        { rel: 'ArtifactLink', url: link(project, repo, '7') },
        { rel: 'ArtifactLink', url: link(otherProject, repo, '8') },
        { rel: 'Hyperlink', url: 'https://evil.invalid/' },
        { rel: 'ArtifactLink', url: 'vstfs:///Git/Commit/unrelated' },
      ] });
      const id = url.includes('/pullRequests/7?') ? 7 : 8;
      return Response.json({ pullRequestId: id, title: `PR ${id}`, status: id === 7 ? 'completed' : 'abandoned',
        repository: { id: repo, name: 'Dépôt', project: { id: id === 7 ? project : otherProject, name: 'Projet' } } });
    });
    const result = await getLinkedPullRequests(42, request, auth);
    expect(result.map((pr) => [pr.id, pr.status])).toEqual([[7, 'completed'], [8, 'abandoned']]);
    expect(result[0]?.url).toMatch(new RegExp(`/${project}/_git/${repo}/pullrequest/7$`));
    expect(calls).toHaveLength(3);
    expect(calls.every((url) => !url.includes('evil.invalid') && !url.startsWith('vstfs:'))).toBe(true);
  });

  it('distingue une liste vide, un lien mal formé et une PR inaccessible', async () => {
    const request = vi.fn<typeof fetch>();
    request.mockResolvedValueOnce(Response.json({ id: 42, relations: [] }));
    expect(await getLinkedPullRequests(42, request, auth)).toEqual([]);
    request.mockResolvedValueOnce(Response.json({ id: 42, relations: [{ rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/%ZZ' }] }));
    await expect(getLinkedPullRequests(42, request, auth)).rejects.toThrow('mal encodé');
    request.mockResolvedValueOnce(Response.json({ id: 42, relations: [{ rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/https%3A%2F%2Fevil.invalid%2F7' }] }));
    await expect(getLinkedPullRequests(42, request, auth)).rejects.toThrow('invalide');
    request.mockResolvedValueOnce(Response.json({ id: 42, relations: [{ rel: 'ArtifactLink', url: link(project, repo, '7') }] }));
    request.mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(getLinkedPullRequests(42, request, auth)).rejects.toThrow('403');
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('refuse un identifiant incohérent renvoyé par Azure', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 42, relations: [{ rel: 'ArtifactLink', url: link(project, repo, '7') }] }))
      .mockResolvedValueOnce(Response.json({ pullRequestId: 7, title: 'PR', repository: { id: repo, project: { id: otherProject } } }));
    await expect(getLinkedPullRequests(42, request, auth)).rejects.toThrow('inattendue');
  });
});
