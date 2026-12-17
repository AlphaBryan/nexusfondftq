import { describe, expect, it, vi } from 'vitest';
import { completeAzurePullRequest, prepareAzurePullRequest } from './azure-pull-request.js';

const id = { id: 123, project: 'Projet', repositoryId: 'repository' };
const sourceCommit = 'a'.repeat(40);
const snapshot = { sourceCommit, sourceRefName: 'refs/heads/feature', targetRefName: 'refs/heads/main' };
const pullRequest = { pullRequestId: 123, title: 'Correction', status: 'active', isDraft: false,
  mergeStatus: 'succeeded', lastMergeSourceCommit: { commitId: sourceCommit }, ...snapshot };
const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });
const authorization = async () => 'Bearer test';

describe('complétion de PR Azure DevOps', () => {
  it('charge les informations actuelles pour confirmation', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(pullRequest));
    await expect(prepareAzurePullRequest(id, authorization, request))
      .resolves.toEqual({ id: 123, title: 'Correction', ...snapshot });
    expect(request).toHaveBeenCalledOnce();
  });

  it('demande une fusion squash sans contournement avec le commit confirmé', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(pullRequest))
      .mockResolvedValueOnce(json({ pullRequestId: 123, status: 'completed' }));
    await expect(completeAzurePullRequest(id, snapshot, true, authorization, request)).resolves.toBe('completed');
    const options = request.mock.calls[1]![1]!;
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(String(options.body))).toEqual({
      status: 'completed', lastMergeSourceCommit: { commitId: sourceCommit },
      completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true, transitionWorkItems: false, bypassPolicy: false },
    });
  });

  it('refuse les branches ou commits modifiés et une PR non prête', async () => {
    for (const changed of [{ targetRefName: 'refs/heads/release' },
      { lastMergeSourceCommit: { commitId: 'b'.repeat(40) } }, { mergeStatus: 'conflicts' }, { isDraft: true }]) {
      const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ ...pullRequest, ...changed }));
      await expect(completeAzurePullRequest(id, snapshot, false, authorization, request)).rejects.toMatchObject({ status: 409 });
      expect(request).toHaveBeenCalledOnce();
    }
  });

  it('ne promet pas une fusion si Azure répond active ou si la réponse est perdue', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(pullRequest))
      .mockResolvedValueOnce(json({ pullRequestId: 123, status: 'active' }));
    await expect(completeAzurePullRequest(id, snapshot, false, authorization, request)).resolves.toBe('pending');
    request.mockResolvedValueOnce(json(pullRequest)).mockRejectedValueOnce(new Error('timeout'));
    await expect(completeAzurePullRequest(id, snapshot, false, authorization, request)).rejects.toThrow('peut-être été demandée');
  });

  it('signale un refus Azure sans réessayer la fusion', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(pullRequest))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(completeAzurePullRequest(id, snapshot, false, authorization, request)).rejects.toThrow('Fusion refusée');
    expect(request).toHaveBeenCalledTimes(2);
    request.mockResolvedValueOnce(json(pullRequest))
      .mockResolvedValueOnce(json({ pullRequestId: 123, status: 'active', mergeStatus: 'failure' }));
    await expect(completeAzurePullRequest(id, snapshot, false, authorization, request)).rejects.toThrow('fusion a échoué');
  });
});
