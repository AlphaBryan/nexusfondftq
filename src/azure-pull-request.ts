import { z } from 'zod';
import { AZURE_ORGANIZATION } from './azure-client.js';
import { azureConnection } from './azure-connection.js';

const commitSchema = z.string().regex(/^[0-9a-f]{40}$/i);
const refSchema = z.string().startsWith('refs/heads/').max(1024);
export const mergeSnapshotSchema = z.object({
  sourceCommit: commitSchema,
  sourceRefName: refSchema,
  targetRefName: refSchema,
}).strict();
export type MergeSnapshot = z.infer<typeof mergeSnapshotSchema>;
type PullRequestIdentity = { id: number; project: string; repositoryId: string };
const pullRequestSchema = z.object({
  pullRequestId: z.number().int().positive(),
  title: z.string(),
  status: z.string(),
  isDraft: z.boolean().optional(),
  mergeStatus: z.string(),
  sourceRefName: refSchema,
  targetRefName: refSchema,
  lastMergeSourceCommit: z.object({ commitId: commitSchema }),
});

export class AzurePullRequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

function pullRequestUrl(pr: PullRequestIdentity): string {
  return `${AZURE_ORGANIZATION}/${encodeURIComponent(pr.project)}/_apis/git/repositories/${encodeURIComponent(pr.repositoryId)}/pullRequests/${pr.id}?api-version=7.1`;
}

async function readPullRequest(pr: PullRequestIdentity, authorization: string, request: typeof fetch) {
  const response = await request(pullRequestUrl(pr), {
    headers: { Authorization: authorization, Accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new AzurePullRequestError(`Lecture de la PR impossible : HTTP ${response.status}.`, 502);
  const parsed = pullRequestSchema.safeParse(await response.json() as unknown);
  if (!parsed.success || parsed.data.pullRequestId !== pr.id) {
    throw new AzurePullRequestError('Réponse Azure DevOps invalide ou fusion pas encore calculée. Actualise la PR.', 502);
  }
  const current = parsed.data;
  if (current.status !== 'active' || current.isDraft === true || current.mergeStatus !== 'succeeded') {
    throw new AzurePullRequestError('La PR doit être active, hors brouillon et son calcul de fusion réussi. Vérifie son état dans Azure DevOps.', 409);
  }
  return {
    id: current.pullRequestId,
    title: current.title,
    sourceRefName: current.sourceRefName,
    targetRefName: current.targetRefName,
    sourceCommit: current.lastMergeSourceCommit.commitId,
  };
}

export async function prepareAzurePullRequest(
  pr: PullRequestIdentity,
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
) {
  return readPullRequest(pr, await authorizationProvider(), request);
}

export async function completeAzurePullRequest(
  pr: PullRequestIdentity,
  snapshot: MergeSnapshot,
  deleteSourceBranch: boolean,
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
): Promise<'completed' | 'pending'> {
  const parsed = mergeSnapshotSchema.safeParse(snapshot);
  if (!parsed.success || typeof deleteSourceBranch !== 'boolean') throw new AzurePullRequestError('Demande de fusion invalide.', 400);
  const authorization = await authorizationProvider();
  const current = await readPullRequest(pr, authorization, request);
  if (current.sourceCommit.toLowerCase() !== parsed.data.sourceCommit.toLowerCase()
      || current.sourceRefName !== parsed.data.sourceRefName || current.targetRefName !== parsed.data.targetRefName) {
    throw new AzurePullRequestError('La PR a changé depuis la confirmation. Actualise et vérifie les branches et les changements.', 409);
  }
  let response: Response;
  try {
    response = await request(pullRequestUrl(pr), {
      method: 'PATCH',
      headers: { Authorization: authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'completed',
        lastMergeSourceCommit: { commitId: parsed.data.sourceCommit },
        completionOptions: { mergeStrategy: 'squash', deleteSourceBranch, transitionWorkItems: false, bypassPolicy: false },
      }),
      redirect: 'error', signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AzurePullRequestError('La réponse Azure DevOps est indisponible : la fusion a peut-être été demandée. Vérifie la PR dans Azure DevOps avant de réessayer.', 502);
  }
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      throw new AzurePullRequestError(`Fusion refusée par Azure DevOps (HTTP ${response.status}). Vérifie les politiques, permissions et changements de la PR.`, 409);
    }
    throw new AzurePullRequestError(`Azure DevOps a répondu HTTP ${response.status} : la fusion a peut-être été demandée. Vérifie la PR avant de réessayer.`, 502);
  }
  let data: unknown;
  try { data = await response.json() as unknown; }
  catch { throw new AzurePullRequestError('Réponse de fusion invalide. Vérifie la PR dans Azure DevOps avant de réessayer.', 502); }
  const result = z.object({
    pullRequestId: z.number(),
    status: z.enum(['active', 'completed']),
    mergeStatus: z.string().optional(),
  }).safeParse(data);
  if (!result.success || result.data.pullRequestId !== pr.id) {
    throw new AzurePullRequestError('Réponse de fusion invalide. Vérifie la PR dans Azure DevOps avant de réessayer.', 502);
  }
  if (result.data.status === 'active' && ['conflicts', 'rejected', 'failure'].includes(result.data.mergeStatus ?? '')) {
    throw new AzurePullRequestError('Azure DevOps indique que la fusion a échoué. Vérifie la PR avant de réessayer.', 409);
  }
  return result.data.status === 'completed' ? 'completed' : 'pending';
}
