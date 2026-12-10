import { describe, expect, it, vi } from 'vitest';
import { AZURE_ORGANIZATION, AZURE_RELEASE_ORGANIZATION, createAzureClient } from './azure-client.js';
import { readDeploymentEvidence } from './deployment-evidence.js';

describe('lectures de preuves de déploiement', () => {
  const signal = new AbortController().signal;
  const factory = (request: typeof fetch) => (release: boolean) =>
    createAzureClient(async () => 'Bearer secret-fictif', request, release ? AZURE_RELEASE_ORGANIZATION : AZURE_ORGANIZATION);

  it('lit la PR avec la connexion du hub sans renvoyer les champs non nécessaires', async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({
      pullRequestId: 36270, status: 'completed', repository: { id: 'repo-id', name: 'repo' },
      lastMergeCommit: { commitId: 'abc', comment: 'contenu inutile' }, secret: 'ne-pas-renvoyer',
    }));
    const result = await readDeploymentEvidence({ operation: 'pull_request', project: 'Fonctions Affaires', repository: 'repo', id: 36270 }, signal, factory(request));
    expect(request).toHaveBeenCalledWith(
      `${AZURE_ORGANIZATION}/Fonctions%20Affaires/_apis/git/repositories/repo/pullRequests/36270?api-version=7.1`,
      expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer secret-fictif' }), redirect: 'error' }),
    );
    expect(result).toEqual({ data: {
      pullRequestId: 36270, status: 'completed', repository: { id: 'repo-id', name: 'repo' }, lastMergeCommit: { commitId: 'abc' },
    } });
  });

  it('filtre les liens de tâche et conserve la pagination des builds', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 42, relations: [
        { rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/projet%2Frepo%2F36270' },
        { rel: 'Hyperlink', url: 'https://exemple.invalid/secret' },
      ] }))
      .mockResolvedValueOnce(Response.json({ value: [{ id: 12, sourceVersion: 'abc', parameters: 'secret' }] }, {
        headers: { 'x-ms-continuationtoken': 'suite' },
      }));
    const makeClient = factory(request);
    expect(await readDeploymentEvidence({ operation: 'workitem_links', project: 'Projet', id: 42 }, signal, makeClient))
      .toEqual({ id: 42, pullRequests: ['vstfs:///Git/PullRequestId/projet%2Frepo%2F36270'] });
    expect(await readDeploymentEvidence({ operation: 'builds', project: 'Projet', repository: 'repo-id', continuation: 'première page' }, signal, makeClient))
      .toEqual({ data: { value: [{ id: 12, sourceVersion: 'abc' }] }, continuation: 'suite' });
    expect(String(request.mock.calls[1]![0])).toContain('continuationToken=premi%C3%A8re+page');
    expect(String(request.mock.calls[1]![0])).toContain('queryOrder=queueTimeDescending');
  });

  it('recherche les builds des deux branches de la PR, même avant sa fusion', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        pullRequestId: 36270, status: 'completed', repository: { id: 'repo-id' },
        sourceRefName: 'refs/heads/Fix-guid', targetRefName: 'refs/heads/main',
      }))
      .mockResolvedValueOnce(Response.json({ value: [{ id: 11, sourceVersion: 'correctif' }] }, { headers: { 'x-ms-continuationtoken': 'suite' } }))
      .mockResolvedValueOnce(Response.json({ value: [{ id: 12, sourceVersion: 'fusion' }] }));
    const result = await readDeploymentEvidence({ operation: 'pull_request_builds', project: 'Projet', repository: 'repo', id: 36270 }, signal, factory(request));
    expect(result).toMatchObject({ branches: [
      { branch: 'refs/heads/Fix-guid', builds: [{ id: 11, sourceVersion: 'correctif' }], continuation: 'suite' },
      { branch: 'refs/heads/main', builds: [{ id: 12, sourceVersion: 'fusion' }], continuation: null },
    ] });
    expect(String(request.mock.calls[1]![0])).toContain('branchName=refs%2Fheads%2FFix-guid');
    expect(String(request.mock.calls[2]![0])).toContain('branchName=refs%2Fheads%2Fmain');
  });

  it('utilise le service de releases et ne divulgue pas les variables ni URLs d’artefacts', async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({
      id: 5, name: 'release', variables: { secret: 'secret-fictif' },
      artifacts: [{ alias: 'ci', type: 'Build', definitionReference: { version: { id: '12', name: 'build' } }, url: 'secret' }],
      environments: [{ name: 'TI', status: 'succeeded', variables: { token: 'secret' } }],
    }));
    expect(await readDeploymentEvidence({ operation: 'release', project: 'Projet', id: 5 }, signal, factory(request)))
      .toEqual({ data: { id: 5, name: 'release', artifacts: [{ alias: 'ci', type: 'Build', definitionReference: { version: { id: '12', name: 'build' } } }], environments: [{ name: 'TI', status: 'succeeded' }] } });
    expect(String(request.mock.calls[0]![0])).toBe(`${AZURE_RELEASE_ORGANIZATION}/Projet/_apis/release/releases/5?api-version=7.1`);
  });

  it('conserve les étapes et les erreurs sans noyer l’agent dans les tâches réussies', async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({ records: [
      { id: 'stage', name: 'Deploy to TI', type: 'Stage', state: 'completed', result: 'succeeded' },
      { id: 'task-ok', type: 'Task', result: 'succeeded' },
      { id: 'task-failed', type: 'Task', result: 'failed' },
    ] }));
    const result = await readDeploymentEvidence({ operation: 'timeline', project: 'Projet', id: 12 }, signal, factory(request));
    expect(result).toMatchObject({ data: { records: [
      { id: 'stage', name: 'Deploy to TI', type: 'Stage', state: 'completed', result: 'succeeded' },
      { id: 'task-failed', type: 'Task', result: 'failed' },
    ] }, note: expect.stringContaining('omises') });
  });

  it('refuse les chemins et opérations arbitraires et signale les erreurs d’accès', async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    const makeClient = factory(request);
    await expect(readDeploymentEvidence({ operation: 'build', project: '../autre', id: 1 }, signal, makeClient)).rejects.toThrow();
    await expect(readDeploymentEvidence({ operation: 'delete', project: 'Projet', id: 1 }, signal, makeClient)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    await expect(readDeploymentEvidence({ operation: 'build', project: 'Projet', id: 1 }, signal, makeClient)).rejects.toThrow('HTTP 401');
  });

  it('n’effectue pas de lecture après annulation', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Annulée'));
    const request = vi.fn<typeof fetch>();
    await expect(readDeploymentEvidence({ operation: 'build', project: 'Projet', id: 1 }, controller.signal, factory(request))).rejects.toThrow('Annulée');
    expect(request).not.toHaveBeenCalled();
  });
});
