import { defineTool } from '@microsoft/copilot-sdk';
import { z } from 'zod';
import { AZURE_RELEASE_ORGANIZATION, createAzureClient } from './azure-client.js';

const name = z.string().trim().min(1).max(200).refine((value) =>
  value !== '.' && value !== '..' && !/[\\/]/.test(value) && ![...value].some((char) => char.charCodeAt(0) < 32));
const id = z.number().int().positive().safe();
const inputSchema = z.object({
  operation: z.enum(['workitem_links', 'pull_request', 'pull_request_commits', 'pull_request_builds', 'builds', 'build', 'timeline', 'artifacts', 'releases', 'release']),
  project: name,
  repository: name.optional(),
  id: id.optional(),
  branch: z.string().min(1).max(500).optional(),
  skip: z.number().int().min(0).max(10000).optional(),
  continuation: z.string().min(1).max(500).optional(),
}).strict();

const commit = z.object({ commitId: z.string() });
const pullRequest = z.object({
  pullRequestId: z.number(), status: z.string(), title: z.string().optional(), creationDate: z.string().optional(),
  closedDate: z.string().optional(), sourceRefName: z.string().optional(), targetRefName: z.string().optional(),
  repository: z.object({ id: z.string(), name: z.string().optional() }),
  lastMergeCommit: commit.nullable().optional(), lastMergeSourceCommit: commit.nullable().optional(), lastMergeTargetCommit: commit.nullable().optional(),
  mergeStatus: z.string().optional(),
});
const reference = z.object({ id: z.string().optional(), name: z.string().optional() });
const build = z.object({
  id: z.number(), buildNumber: z.string().optional(), status: z.string().optional(), result: z.string().optional(),
  sourceBranch: z.string().optional(), sourceVersion: z.string().optional(), queueTime: z.string().optional(),
  startTime: z.string().optional(), finishTime: z.string().optional(),
  definition: z.object({ id: z.number().optional(), name: z.string().optional() }).optional(),
  repository: z.object({ id: z.string().optional(), name: z.string().optional(), type: z.string().optional() }).optional(),
});
const releaseArtifact = z.object({
  alias: z.string().optional(), type: z.string().optional(),
  definitionReference: z.object({
    definition: reference.optional(), version: reference.optional(), project: reference.optional(),
  }).optional(),
});
const environment = z.object({
  id: z.number().optional(), name: z.string().optional(), status: z.string().optional(),
  deploySteps: z.array(z.object({
    status: z.string().optional(), deploymentStatus: z.string().optional(),
    startedOn: z.string().optional(), completedOn: z.string().optional(),
  })).optional(),
});
const release = z.object({
  id: z.number(), name: z.string().optional(), status: z.string().optional(), createdOn: z.string().optional(),
  releaseDefinition: z.object({ id: z.number().optional(), name: z.string().optional() }).optional(),
  artifacts: z.array(releaseArtifact).optional(), environments: z.array(environment).optional(),
});
const timeline = z.object({ records: z.array(z.object({
  id: z.string(), parentId: z.string().nullable().optional(), name: z.string().optional(),
  type: z.string().optional(), state: z.string().optional(), result: z.string().nullable().optional(),
  startTime: z.string().nullable().optional(), finishTime: z.string().nullable().optional(),
})) });
const list = <T extends z.ZodTypeAny>(item: T) => z.object({ value: z.array(item) });

type ClientFactory = (releaseApi: boolean) => Promise<Awaited<ReturnType<typeof createAzureClient>>>;

export async function readDeploymentEvidence(
  raw: unknown,
  signal: AbortSignal,
  makeClient: ClientFactory = (releaseApi) => createAzureClient(undefined, undefined, releaseApi ? AZURE_RELEASE_ORGANIZATION : undefined),
) {
  const input = inputSchema.parse(raw);
  const needsRepository = ['pull_request', 'pull_request_commits', 'pull_request_builds', 'builds'].includes(input.operation);
  const needsId = !['builds', 'releases'].includes(input.operation);
  if (needsRepository && !input.repository) throw new Error('Le dépôt est requis pour cette lecture.');
  if (needsId && !input.id) throw new Error('L’identifiant est requis pour cette lecture.');
  signal.throwIfAborted();
  const client = await makeClient(input.operation === 'release' || input.operation === 'releases');
  signal.throwIfAborted();
  const project = encodeURIComponent(input.project);
  const repository = encodeURIComponent(input.repository ?? '');
  const params = new URLSearchParams({ 'api-version': '7.1' });
  if (input.operation === 'pull_request_builds') {
    const pr = await client.call(`/${project}/_apis/git/repositories/${repository}/pullRequests/${input.id}?${params}`, pullRequest);
    if (!pr.data.sourceRefName || !pr.data.targetRefName) throw new Error('Branches source et cible de la PR indisponibles.');
    const branches = await Promise.all([pr.data.sourceRefName, pr.data.targetRefName].map(async (branch) => {
      const query = new URLSearchParams({
        'api-version': '7.1', repositoryId: pr.data.repository.id, repositoryType: 'TfsGit',
        branchName: branch, '$top': '20', queryOrder: 'queueTimeDescending',
      });
      const page = await client.call(`/${project}/_apis/build/builds?${query}`, list(build));
      return { branch, builds: page.data.value, continuation: page.response.headers.get('x-ms-continuationtoken') };
    }));
    signal.throwIfAborted();
    return { pullRequest: pr.data, branches };
  }
  let path: string;
  let schema: z.ZodTypeAny;
  switch (input.operation) {
    case 'workitem_links':
      path = `/${project}/_apis/wit/workitems/${input.id}`;
      params.set('$expand', 'relations');
      schema = z.object({ id: z.number(), relations: z.array(z.object({ rel: z.string(), url: z.string() })).optional() });
      break;
    case 'pull_request':
      path = `/${project}/_apis/git/repositories/${repository}/pullRequests/${input.id}`;
      schema = pullRequest;
      break;
    case 'pull_request_commits':
      path = `/${project}/_apis/git/repositories/${repository}/pullRequests/${input.id}/commits`;
      params.set('$top', '50'); params.set('$skip', String(input.skip ?? 0));
      schema = list(commit);
      break;
    case 'builds':
      path = `/${project}/_apis/build/builds`;
      params.set('repositoryId', input.repository!); params.set('repositoryType', 'TfsGit');
      params.set('$top', '50'); params.set('queryOrder', 'queueTimeDescending');
      if (input.branch) params.set('branchName', input.branch);
      if (input.continuation) params.set('continuationToken', input.continuation);
      schema = list(build);
      break;
    case 'build':
      path = `/${project}/_apis/build/builds/${input.id}`;
      schema = build;
      break;
    case 'timeline':
      path = `/${project}/_apis/build/builds/${input.id}/timeline`;
      schema = timeline;
      break;
    case 'artifacts':
      path = `/${project}/_apis/build/builds/${input.id}/artifacts`;
      schema = list(z.object({ id: z.number().optional(), name: z.string(), resource: z.object({ type: z.string().optional() }).optional() }));
      break;
    case 'releases':
      path = `/${project}/_apis/release/releases`;
      params.set('$top', '50'); params.set('$expand', 'environments');
      if (input.continuation) params.set('continuationToken', input.continuation);
      schema = list(release);
      break;
    case 'release':
      path = `/${project}/_apis/release/releases/${input.id}`;
      schema = release;
      break;
  }
  const result = await client.call(`${path}?${params}`, schema);
  signal.throwIfAborted();
  if (input.operation === 'workitem_links') {
    const item = z.object({ id: z.number(), relations: z.array(z.object({ rel: z.string(), url: z.string() })).optional() }).parse(result.data);
    const pullRequests = (item.relations ?? []).filter((relation) => relation.rel === 'ArtifactLink'
      && /^vstfs:\/\/\/Git\/PullRequestId\//i.test(relation.url)).map((relation) => relation.url);
    return { id: item.id, pullRequests };
  }
  if (input.operation === 'timeline') {
    const records = timeline.parse(result.data).records;
    return {
      data: { records: records.filter((record) => ['Stage', 'Phase', 'Job', 'Checkpoint'].includes(record.type ?? '')
        || (record.result !== undefined && record.result !== null && !['succeeded', 'skipped'].includes(record.result))) },
      note: 'Étapes, phases, jobs, points de contrôle et autres enregistrements en échec ou partiellement réussis ; tâches réussies omises.',
    };
  }
  return {
    data: result.data,
    ...(input.operation === 'pull_request_commits' ? { nextSkip: list(commit).parse(result.data).value.length === 50 ? (input.skip ?? 0) + 50 : null } : {}),
    ...(['builds', 'releases'].includes(input.operation) ? { continuation: result.response.headers.get('x-ms-continuationtoken') } : {}),
  };
}

export function deploymentEvidenceTool(signal: AbortSignal) {
  return defineTool('read_azure_deployment_evidence', {
    description: 'Lire les métadonnées Azure DevOps en lecture seule avec la connexion du hub. pull_request_builds compare les builds récents des branches source et cible d’une PR. Autres opérations : workitem_links, pull_request, pull_request_commits, builds, build, timeline, artifacts, releases, release. Les builds demandent l’ID du dépôt, fourni par pull_request. Les listes sont paginées.',
    parameters: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['workitem_links', 'pull_request', 'pull_request_commits', 'pull_request_builds', 'builds', 'build', 'timeline', 'artifacts', 'releases', 'release'] },
        project: { type: 'string', description: 'Nom ou ID du projet Azure DevOps.' },
        repository: { type: 'string', description: 'Nom ou ID du dépôt ; ID requis pour builds.' },
        id: { type: 'integer', description: 'ID de la tâche, PR, build ou release selon l’opération.' },
        branch: { type: 'string', description: 'Branche exacte optionnelle pour builds.' },
        skip: { type: 'integer', description: 'Pagination des commits de PR.' },
        continuation: { type: 'string', description: 'Jeton de continuation retourné par builds ou releases.' },
      },
      required: ['operation', 'project'], additionalProperties: false,
    },
    skipPermission: true,
    handler: (input) => readDeploymentEvidence(input, signal),
  });
}
