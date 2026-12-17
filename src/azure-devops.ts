import { z } from 'zod';
import { createHash } from 'node:crypto';
import { azureConnection } from './azure-connection.js';
import { AZURE_ORGANIZATION as ORGANIZATION, createAzureClient } from './azure-client.js';

const PAGE_SIZE = 100;
const PROJECT_CONCURRENCY = 4;
const PR_DETAIL_CONCURRENCY = 4;
const EFFORT_CONCURRENCY = 4;
const EFFORT_FIELDS = ['Microsoft.VSTS.Scheduling.OriginalEstimate', 'Microsoft.VSTS.Scheduling.RemainingWork', 'Microsoft.VSTS.Scheduling.CompletedWork'];
const collection = <T extends z.ZodTypeAny>(item: T) => z.object({ value: z.array(item) });
const projectSchema = z.object({ id: z.string(), name: z.string() });
const workItemSchema = z.object({
  id: z.number(),
  rev: z.number().int().positive().safe().optional(),
  fields: z.object({
    'System.Title': z.string(),
    'System.State': z.string(),
    'System.WorkItemType': z.string(),
    'System.ChangedDate': z.string(),
    'System.CreatedBy': z.object({ displayName: z.string().nullable().optional() }).nullable().optional(),
    'System.Parent': z.number().optional(),
    'System.TeamProject': z.string().optional(),
    'Microsoft.VSTS.Scheduling.OriginalEstimate': z.number().finite().nonnegative().nullable().optional(),
    'Microsoft.VSTS.Scheduling.RemainingWork': z.number().finite().nonnegative().nullable().optional(),
    'Microsoft.VSTS.Scheduling.CompletedWork': z.number().finite().nonnegative().nullable().optional(),
  }),
});
const pullRequestSchema = z.object({
  pullRequestId: z.number(),
  title: z.string(),
  repository: z.object({ id: z.string(), name: z.string() }),
  reviewers: z.array(z.object({
    id: z.string(),
    vote: z.number().optional(),
    displayName: z.string().nullable().optional(),
    isRequired: z.boolean().optional(),
    isContainer: z.boolean().optional(),
  })).optional(),
  createdBy: z.object({ id: z.string() }).optional(),
  mergeStatus: z.string().optional(),
  isDraft: z.boolean().optional(),
  lastMergeCommit: z.object({ commitId: z.string().nullable().optional() }).nullable().optional(),
});
const pullRequestBuildSchema = z.object({
  id: z.number().int().positive(),
  definition: z.object({ id: z.number().int().positive(), name: z.string() }),
  status: z.string(),
  result: z.string().nullable().optional(),
  sourceVersion: z.string().nullable().optional(),
});
const pullRequestStatusSchema = z.object({
  id: z.number().optional(),
  state: z.enum(['notApplicable', 'notSet', 'pending', 'succeeded', 'failed', 'error', 'canceled', 'cancelled', 'notFound']).nullable().optional(),
  context: z.object({ name: z.string(), genre: z.string().optional() }).optional(),
  description: z.string().optional(),
  iterationId: z.number().int().positive().optional(),
  updatedDate: z.string().datetime({ offset: true }).optional(),
});
const prThreadSchema = z.object({
  id: z.number().optional(),
  status: z.string().optional(),
  isDeleted: z.boolean().optional(),
  isResolved: z.boolean().optional(),
  comments: z.array(z.object({
    id: z.number().optional(),
    commentType: z.string().optional(),
    isDeleted: z.boolean().optional(),
    author: z.object({ id: z.string() }).optional(),
  })).default([]),
});
const MINIMUM_REVIEWERS_POLICY_TYPE = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd';
export type PolicyBlockerKind = 'approvals' | 'requiredReviewers' | 'comments' | 'build' | 'workItems' | 'status' | 'other';
const POLICY_BLOCKER_KINDS: Record<string, PolicyBlockerKind> = {
  [MINIMUM_REVIEWERS_POLICY_TYPE]: 'approvals',
  'fd2167ab-b0be-447a-8ec8-39368250530e': 'requiredReviewers',
  'c6a1889d-b943-4856-b76f-9e46bb6b0df2': 'comments',
  '0609b952-1397-4640-95ec-e00a01b2c241': 'build',
  '40e92b44-2fe1-4dd6-b3d8-74a9c21d0c6e': 'workItems',
  'cbdc66da-9728-4af8-aada-9a5a32e4a226': 'status',
};
const policyEvaluationSchema = z.object({
  status: z.enum(['queued', 'running', 'approved', 'rejected', 'notApplicable', 'broken']),
  configuration: z.object({
    isBlocking: z.boolean(),
    isEnabled: z.boolean().optional(),
    type: z.object({ id: z.string() }).optional(),
    settings: z.object({
      minimumApproverCount: z.number().int().nonnegative().optional(),
      creatorVoteCounts: z.boolean().optional(),
      requiredReviewerIds: z.array(z.string()).optional(),
    }).passthrough().optional(),
  }),
});
type Project = z.infer<typeof projectSchema>;

interface WorkItem {
  id: number;
  title: string;
  state: string;
  type: string;
  project: string;
  url: string;
  changedDate: string;
  createdBy?: string;
  parentId?: number;
  effort?: { revision: number; originalEstimate: number | null; remaining: number | null; completed: number | null; updatedAt?: string | null };
}

export interface AzureDashboard {
  accountKey?: string;
  displayName?: string;
  workItems: WorkItem[];
  contextParents: WorkItem[];
  pullRequests: Array<{
    id: number;
    title: string;
    project: string;
    repository: string;
    repositoryId?: string;
    url: string;
    commentCount: number;
    commentIds?: string[];
    commentsAvailable?: boolean;
    unresolvedThreadsAvailable?: boolean;
    unresolvedThreadCount?: number;
    createdByMe?: boolean;
    reviewRequested?: boolean;
    reviewerVote?: number | null;
    reviewerVotes?: { approved: number; suggestions: number; waitingForAuthor: number; rejected: number; noVote: number };
    /** Approbations (vote >= 5) comptées comme la politique « nombre minimal de réviseurs ». */
    approvalCount?: number;
    /** Approbations exigées par la politique bloquante « nombre minimal de réviseurs », si elle existe. */
    requiredApprovals?: number;
    /** Métadonnées déjà présentes sur la PR et règles distinctes de réviseurs obligatoires en attente. */
    requiredReviewers?: Array<{ id: string; displayName?: string; isContainer?: boolean; vote?: number }>;
    requiredReviewerPolicies?: Array<{ minimumApproverCount?: number; requiredReviewerIds?: string[] }>;
    /** Discussions ouvertes par l'utilisateur connecté et encore à traiter. */
    myOpenThreadCount?: number;
    mergeStatus?: string | null;
    isDraft?: boolean;
    policyStatus?: 'approved' | 'pending' | 'blocked';
    /** Règles bloquantes non satisfaites, par nature, pour expliquer précisément pourquoi la fusion attend. */
    policyBlockers?: Array<{ kind: PolicyBlockerKind; status: 'blocked' | 'pending' }>;
    pipelinesAvailable?: boolean;
    pipelines?: Array<{
      name: string;
      url: string;
      status: 'succeeded' | 'failed' | 'pending' | 'canceled' | 'partiallySucceeded' | 'unknown';
      freshness: 'current' | 'outdated' | 'unknown';
    }>;
    checks?: Array<{ name: string; state: NonNullable<z.infer<typeof pullRequestStatusSchema>['state']> | 'unknown'; description?: string }>;
    checksAvailable?: boolean;
  }>;
  errors: Array<{ project: string; section: string; message: string }>;
}

export async function loadScope(call: Awaited<ReturnType<typeof createAzureClient>>['call']) {
  const identity = await call(
    '/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1',
    z.object({ authenticatedUser: z.object({
      id: z.guid(),
      customDisplayName: z.string().nullable().optional(),
      providerDisplayName: z.string().nullable().optional(),
      displayName: z.string().nullable().optional(),
    }) }),
  );
  const projects: Project[] = [];
  let continuation: string | null = null;
  const seenTokens = new Set<string>();
  do {
    const params = new URLSearchParams({ 'api-version': '7.1', '$top': String(PAGE_SIZE) });
    if (continuation) params.set('continuationToken', continuation);
    const page = await call(`/_apis/projects?${params}`, collection(projectSchema));
    projects.push(...page.data.value);
    continuation = page.response.headers.get('x-ms-continuationtoken');
    if (continuation && seenTokens.has(continuation)) throw new Error('Azure DevOps : pagination des projets invalide');
    if (continuation) seenTokens.add(continuation);
  } while (continuation);
  return { identity, projects };
}

export async function getAzurePullRequestHistory(
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
  now = new Date(),
) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (start.getDay() + 6) % 7 - 21);
  const { call } = await createAzureClient(authorizationProvider, request);
  const { identity, projects } = await loadScope(call);
  const schema = pullRequestSchema.extend({
    status: z.enum(['active', 'completed', 'abandoned']),
    creationDate: z.string().datetime({ offset: true }),
  });
  type HistoryItem = {
    id: number; title: string; project: string; repository: string;
    url: string; status: z.infer<typeof schema>['status']; creationDate: string;
  };
  const results: HistoryItem[][] = new Array(projects.length);
  const errors: AzureDashboard['errors'] = [];
  let nextProject = 0;
  await Promise.all(Array.from({ length: Math.min(PROJECT_CONCURRENCY, projects.length) }, async () => {
    while (nextProject < projects.length) {
      const index = nextProject++;
      const project = projects[index]!;
      const projectPath = encodeURIComponent(project.id);
      try {
        const items: HistoryItem[] = [];
        for (let skip = 0; ; skip += PAGE_SIZE) {
          const params = new URLSearchParams({
            'api-version': '7.1',
            'searchCriteria.creatorId': identity.data.authenticatedUser.id,
            'searchCriteria.status': 'all',
            'searchCriteria.queryTimeRangeType': 'created',
            'searchCriteria.minTime': start.toISOString(),
            'searchCriteria.maxTime': now.toISOString(),
            '$top': String(PAGE_SIZE), '$skip': String(skip),
          });
          const page = await call(`/${projectPath}/_apis/git/pullrequests?${params}`, collection(schema));
          for (const item of page.data.value) {
            const created = Date.parse(item.creationDate);
            if (created < start.getTime() || created > now.getTime()) continue;
            items.push({
              id: item.pullRequestId, title: item.title, project: project.name,
              repository: item.repository.name, status: item.status, creationDate: item.creationDate,
              url: `${ORGANIZATION}/${projectPath}/_git/${encodeURIComponent(item.repository.id)}/pullrequest/${item.pullRequestId}`,
            });
          }
          if (page.data.value.length < PAGE_SIZE) break;
        }
        results[index] = items;
      } catch (error) {
        errors.push({ project: project.name, section: 'Historique PR', message: message(error) });
        results[index] = [];
      }
    }
  }));
  const unique = new Map(results.flat().map((item) => [item.id, item]));
  return {
    startDate: start.toISOString(), endDate: now.toISOString(), errors,
    pullRequests: [...unique.values()].sort((a, b) => Date.parse(b.creationDate) - Date.parse(a.creationDate) || b.id - a.id),
  };
}

export async function getAzureDashboard(
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
): Promise<AzureDashboard> {
  const { call } = await createAzureClient(authorizationProvider, request);

  async function loadComments(projectPath: string, repositoryId: string, pullRequestId: number, myId: string) {
    const threads = await call(
      `/${projectPath}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${pullRequestId}/threads?api-version=7.1`,
      collection(prThreadSchema),
    );
    const visibleThreads = threads.data.value.filter((thread) => !thread.isDeleted);
    const comments = visibleThreads.flatMap((thread) => thread.comments
      .filter((comment) => comment.commentType !== 'system' && !comment.isDeleted)
      .map((comment) => thread.id !== undefined && comment.id !== undefined ? `${thread.id}:${comment.id}` : null));
    const activeThreads = visibleThreads.filter((thread) =>
      thread.comments.some((comment) => comment.commentType !== 'system' && !comment.isDeleted));
    const threadResolved = (thread: z.infer<typeof prThreadSchema>) => {
      if (thread.status === 'active' || thread.status === 'pending') return false;
      if (['fixed', 'wontFix', 'closed', 'byDesign'].includes(thread.status ?? '')) return true;
      if (thread.status === undefined && typeof thread.isResolved === 'boolean') return thread.isResolved;
      return null;
    };
    const resolvedStates = activeThreads.map(threadResolved);
    const unresolvedThreadsAvailable = resolvedStates.every((resolved) => resolved !== null);
    const openedByMe = (thread: z.infer<typeof prThreadSchema>) => thread.comments
      .find((comment) => comment.commentType !== 'system' && !comment.isDeleted)?.author?.id.toLowerCase() === myId.toLowerCase();
    return {
      commentCount: comments.length,
      ...(comments.every((id): id is string => id !== null) ? { commentIds: comments } : {}),
      unresolvedThreadsAvailable,
      ...(unresolvedThreadsAvailable
        ? {
          unresolvedThreadCount: resolvedStates.filter((resolved) => resolved === false).length,
          myOpenThreadCount: activeThreads.filter((thread, index) => resolvedStates[index] === false && openedByMe(thread)).length,
        }
        : {}),
    };
  }

  async function loadPolicies(projectPath: string, projectId: string, pullRequestId: number) {
    const evaluations: z.infer<typeof policyEvaluationSchema>[] = [];
    for (let skip = 0; ; skip += PAGE_SIZE) {
      const params = new URLSearchParams({
        artifactId: `vstfs:///CodeReview/CodeReviewId/${projectId}/${pullRequestId}`,
        'api-version': '7.1-preview.1',
        '$top': String(PAGE_SIZE),
        '$skip': String(skip),
      });
      const page = await call(`/${projectPath}/_apis/policy/evaluations?${params}`, collection(policyEvaluationSchema));
      evaluations.push(...page.data.value);
      if (page.data.value.length < PAGE_SIZE) break;
    }
    const blocking = evaluations.filter(({ configuration }) => configuration.isBlocking && configuration.isEnabled !== false);
    const reviewerPolicies = blocking.filter(({ status, configuration }) => status !== 'notApplicable'
      && configuration.type?.id.toLowerCase() === MINIMUM_REVIEWERS_POLICY_TYPE
      && configuration.settings?.minimumApproverCount !== undefined);
    const strictest = reviewerPolicies.reduce<z.infer<typeof policyEvaluationSchema> | undefined>((best, policy) =>
      !best || policy.configuration.settings!.minimumApproverCount! > best.configuration.settings!.minimumApproverCount! ? policy : best, undefined);
    const reviewers = strictest
      ? { requiredApprovals: strictest.configuration.settings!.minimumApproverCount!, creatorVoteCounts: strictest.configuration.settings!.creatorVoteCounts === true }
      : undefined;
    const status = blocking.some(({ status }) => status === 'rejected' || status === 'broken') ? 'blocked' as const
      : blocking.some(({ status }) => status === 'queued' || status === 'running') ? 'pending' as const
        : 'approved' as const;
    const blockers: Array<{ kind: PolicyBlockerKind; status: 'blocked' | 'pending' }> = [];
    const requiredReviewerPolicies = blocking
      .filter(({ status, configuration }) => ['rejected', 'broken', 'queued', 'running'].includes(status)
        && POLICY_BLOCKER_KINDS[configuration.type?.id.toLowerCase() ?? ''] === 'requiredReviewers')
      .map(({ configuration }) => ({
        ...(configuration.settings?.minimumApproverCount !== undefined ? { minimumApproverCount: configuration.settings.minimumApproverCount } : {}),
        ...(configuration.settings?.requiredReviewerIds !== undefined ? { requiredReviewerIds: configuration.settings.requiredReviewerIds } : {}),
      }));
    for (const { status: evaluation, configuration } of blocking) {
      const blockerStatus = evaluation === 'rejected' || evaluation === 'broken' ? 'blocked' as const
        : evaluation === 'queued' || evaluation === 'running' ? 'pending' as const : null;
      if (!blockerStatus) continue;
      const kind = POLICY_BLOCKER_KINDS[configuration.type?.id.toLowerCase() ?? ''] ?? 'other';
      const existing = blockers.find((blocker) => blocker.kind === kind);
      if (!existing) blockers.push({ kind, status: blockerStatus });
      else if (blockerStatus === 'blocked') existing.status = 'blocked';
    }
    return { status, reviewers, blockers, requiredReviewerPolicies };
  }

  async function loadPullRequestBuilds(projectPath: string, item: z.infer<typeof pullRequestSchema>) {
    const builds = new Map<number, z.infer<typeof pullRequestBuildSchema>>();
    const seenTokens = new Set<string>();
    let continuation: string | null = null;
    do {
      const params = new URLSearchParams({
        'api-version': '7.1',
        branchName: `refs/pull/${item.pullRequestId}/merge`,
        repositoryId: item.repository.id,
        repositoryType: 'TfsGit',
        queryOrder: 'queueTimeDescending',
        maxBuildsPerDefinition: '1',
        '$top': String(PAGE_SIZE),
      });
      if (continuation) params.set('continuationToken', continuation);
      const page = await call(`/${projectPath}/_apis/build/builds?${params}`, collection(pullRequestBuildSchema));
      for (const build of page.data.value) {
        if (!builds.has(build.definition.id)) builds.set(build.definition.id, build);
      }
      continuation = page.response.headers.get('x-ms-continuationtoken');
      if (continuation && seenTokens.has(continuation)) throw new Error('Azure DevOps : pagination des pipelines invalide');
      if (continuation) seenTokens.add(continuation);
    } while (continuation);

    return [...builds.values()].map((build): NonNullable<AzureDashboard['pullRequests'][number]['pipelines']>[number] => {
      const status = build.status === 'completed'
        ? (['succeeded', 'failed', 'canceled', 'partiallySucceeded'] as const).find((result) => result === build.result) ?? 'unknown'
        : ['inProgress', 'notStarted', 'postponed', 'cancelling'].includes(build.status) ? 'pending' : 'unknown';
      const currentCommit = item.mergeStatus === 'succeeded' ? item.lastMergeCommit?.commitId : undefined;
      const freshness = currentCommit && build.sourceVersion
        ? currentCommit.toLowerCase() === build.sourceVersion.toLowerCase() ? 'current' : 'outdated'
        : 'unknown';
      return {
        name: build.definition.name,
        url: `${ORGANIZATION}/${projectPath}/_build/results?buildId=${build.id}`,
        status,
        freshness,
      };
    });
  }

  const { identity, projects } = await loadScope(call);

  async function loadProject(project: Project): Promise<AzureDashboard> {
    const dashboard: AzureDashboard = { workItems: [], contextParents: [], pullRequests: [], errors: [] };
    const projectPath = encodeURIComponent(project.id);
    const [workItems, pullRequests] = await Promise.allSettled([
      (async () => {
        const query = await call(
          `/${projectPath}/_apis/wit/wiql?api-version=7.1`,
          z.object({ workItems: z.array(z.object({ id: z.number() })) }),
          { query: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AssignedTo] = @Me ORDER BY [System.ChangedDate] DESC' },
        );
        const ids = query.data.workItems.map((item) => item.id);
        const items: AzureDashboard['workItems'] = [];
        for (let i = 0; i < ids.length; i += 200) {
          const batch = await call(
            `/${projectPath}/_apis/wit/workitemsbatch?api-version=7.1`,
            collection(workItemSchema),
            {
              ids: ids.slice(i, i + 200),
              fields: ['System.Title', 'System.State', 'System.WorkItemType', 'System.ChangedDate', 'System.CreatedBy', 'System.Parent',
                'Microsoft.VSTS.Scheduling.OriginalEstimate', 'Microsoft.VSTS.Scheduling.RemainingWork', 'Microsoft.VSTS.Scheduling.CompletedWork'],
              errorPolicy: 'Fail',
            },
          );
          items.push(...batch.data.value.map((item) => ({
            id: item.id,
            title: item.fields['System.Title'],
            state: item.fields['System.State'],
            type: item.fields['System.WorkItemType'],
            project: project.name,
            url: `${ORGANIZATION}/${projectPath}/_workitems/edit/${item.id}`,
            changedDate: item.fields['System.ChangedDate'],
            createdBy: item.fields['System.CreatedBy']?.displayName?.trim() || undefined,
            parentId: item.fields['System.Parent'],
            ...(item.rev && item.fields['System.WorkItemType'].trim().toLowerCase() === 'task' && item.fields['System.Parent']
              ? { effort: {
                revision: item.rev,
                originalEstimate: item.fields['Microsoft.VSTS.Scheduling.OriginalEstimate'] ?? null,
                remaining: item.fields['Microsoft.VSTS.Scheduling.RemainingWork'] ?? null,
                completed: item.fields['Microsoft.VSTS.Scheduling.CompletedWork'] ?? null,
              } } : {}),
          })));
        }
        const withHours = items.filter((item) => item.effort && /^(active|actif)$/i.test(item.state.trim())
          && [item.effort.originalEstimate, item.effort.remaining, item.effort.completed].some((value) => value !== null));
        let nextEffort = 0;
        await Promise.all(Array.from({ length: Math.min(EFFORT_CONCURRENCY, withHours.length) }, async () => {
          while (nextEffort < withHours.length) {
            const item = withHours[nextEffort++]!;
            const effort = item.effort!;
            try {
              const updateSchema = z.object({
                rev: z.number().int().positive(),
                fields: z.record(z.string(), z.unknown()).optional(),
              });
              let latestRevision = 0;
              let latestDate: string | null = null;
              let foundSnapshot = false;
              const seen = new Set<number>();
              for (let skip = 0; ;) {
                const params = new URLSearchParams({ 'api-version': '7.1', '$top': String(PAGE_SIZE), '$skip': String(skip) });
                const page = await call(`/${projectPath}/_apis/wit/workitems/${item.id}/updates?${params}`, collection(updateSchema));
                if (!page.data.value.length) break;
                for (const update of page.data.value) {
                  if (seen.has(update.rev)) throw new Error('Pagination de l’historique invalide');
                  seen.add(update.rev);
                  if (update.rev === effort.revision) foundSnapshot = true;
                  if (update.rev > effort.revision || update.rev <= latestRevision
                    || !EFFORT_FIELDS.some((field) => Object.hasOwn(update.fields ?? {}, field))) continue;
                  const changed = z.object({ newValue: z.string().datetime({ offset: true }) }).safeParse(update.fields?.['System.ChangedDate']);
                  if (!changed.success) throw new Error('Date de modification des heures indisponible');
                  latestRevision = update.rev;
                  latestDate = changed.data.newValue;
                }
                if (foundSnapshot) break;
                skip += page.data.value.length;
              }
              if (!foundSnapshot || !latestDate) throw new Error('Historique des heures incomplet');
              effort.updatedAt = latestDate;
            } catch (error) {
              effort.updatedAt = null;
              dashboard.errors.push({ project: project.name, section: 'Historique des heures', message: `#${item.id} : ${message(error)}` });
            }
          }
        }));
        const assignedIds = new Set(items.map((item) => item.id));
        const parentIds = [...new Set(items
          .filter((item) => item.type.trim().toLowerCase() === 'task' && item.parentId && !assignedIds.has(item.parentId))
          .map((item) => item.parentId!))];
        for (let i = 0; i < parentIds.length; i += 200) {
          const batchIds = parentIds.slice(i, i + 200);
          try {
            const batch = await call(
              '/_apis/wit/workitemsbatch?api-version=7.1',
              collection(workItemSchema),
              {
                ids: batchIds,
                fields: ['System.Title', 'System.State', 'System.WorkItemType', 'System.ChangedDate', 'System.CreatedBy', 'System.TeamProject'],
                errorPolicy: 'Omit',
              },
            );
            const validParents = batch.data.value.filter((item) => item.fields['System.TeamProject']);
            const returnedIds = new Set(validParents.map((item) => item.id));
            const missing = batchIds.filter((id) => !returnedIds.has(id));
            if (missing.length) {
              dashboard.errors.push({ project: project.name, section: 'Parents des tâches', message: `Parents inaccessibles ou incomplets : ${missing.join(', ')}` });
            }
            for (const item of validParents) {
              const parentProject = item.fields['System.TeamProject'];
              if (!parentProject) continue;
              dashboard.contextParents.push({
                id: item.id,
                title: item.fields['System.Title'],
                state: item.fields['System.State'],
                type: item.fields['System.WorkItemType'],
                project: parentProject,
                url: `${ORGANIZATION}/${encodeURIComponent(parentProject)}/_workitems/edit/${item.id}`,
                changedDate: item.fields['System.ChangedDate'],
                createdBy: item.fields['System.CreatedBy']?.displayName?.trim() || undefined,
              });
            }
          } catch (error) {
            dashboard.errors.push({ project: project.name, section: 'Parents des tâches', message: message(error) });
          }
        }
        return items;
      })(),
      (async () => {
        const found = new Map<number, {
          item: z.infer<typeof pullRequestSchema>;
          createdByMe: boolean;
          reviewRequested: boolean;
        }>();
        for (const role of ['creator', 'reviewer'] as const) {
          for (let skip = 0; ; skip += PAGE_SIZE) {
            const params = new URLSearchParams({
              'api-version': '7.1',
              [`searchCriteria.${role === 'creator' ? 'creatorId' : 'reviewerId'}`]: identity.data.authenticatedUser.id,
              'searchCriteria.status': 'active',
              '$top': String(PAGE_SIZE),
              '$skip': String(skip),
            });
            let pageItems: z.infer<typeof pullRequestSchema>[];
            try {
              pageItems = (await call(`/${projectPath}/_apis/git/pullrequests?${params}`, collection(pullRequestSchema))).data.value;
            } catch (error) {
              if (role === 'creator') throw error;
              dashboard.errors.push({ project: project.name, section: 'PR à réviser', message: message(error) });
              break;
            }
            for (const item of pageItems) {
              const previous = found.get(item.pullRequestId);
              found.set(item.pullRequestId, {
                item,
                createdByMe: role === 'creator' || previous?.createdByMe === true,
                reviewRequested: role === 'reviewer' || previous?.reviewRequested === true,
              });
            }
            if (pageItems.length < PAGE_SIZE) break;
          }
        }

        const entries = [...found.values()];
        const items: AzureDashboard['pullRequests'] = new Array(entries.length);
        const detailErrors: Array<Array<{ project: string; section: string; message: string }>> =
          Array.from({ length: entries.length }, () => []);
        let nextPullRequest = 0;
        await Promise.all(Array.from({ length: Math.min(PR_DETAIL_CONCURRENCY, entries.length) }, async () => {
          while (nextPullRequest < entries.length) {
            const index = nextPullRequest++;
            const { item, createdByMe, reviewRequested } = entries[index]!;
            const commentsTask = loadComments(projectPath, item.repository.id, item.pullRequestId, identity.data.authenticatedUser.id)
              .then(
                (value) => ({ value, failed: false, error: null as unknown }),
                (error: unknown) => ({ value: { commentCount: 0, commentsAvailable: false }, failed: true, error }),
              );
            const statusesTask = call(
              `/${projectPath}/_apis/git/repositories/${encodeURIComponent(item.repository.id)}/pullRequests/${item.pullRequestId}/statuses?api-version=7.1`,
              collection(pullRequestStatusSchema),
            ).then((result) => ({
              checks: [...result.data.value.reduce((latest, status, statusIndex) => {
                const key = status.context
                  ? `${status.context.genre ?? ''}\u0000${status.context.name}`
                  : `status-${status.id ?? statusIndex}`;
                const previous = latest.get(key);
                const currentIteration = status.iterationId ?? 0;
                const previousIteration = previous?.iterationId ?? 0;
                const currentDate = status.updatedDate ? Date.parse(status.updatedDate) : 0;
                const previousDate = previous?.updatedDate ? Date.parse(previous.updatedDate) : 0;
                if (!previous || currentIteration > previousIteration
                  || (currentIteration === previousIteration && currentDate >= previousDate)) latest.set(key, status);
                return latest;
              }, new Map<string, z.infer<typeof pullRequestStatusSchema>>()).values()].map(({ state, context, description }): NonNullable<AzureDashboard['pullRequests'][number]['checks']>[number] => ({
                name: context?.name ?? 'Vérification',
                state: state ?? 'unknown',
                ...(description ? { description } : {}),
              })),
              failed: false,
              error: null as unknown,
            }), (error: unknown) => ({ checks: undefined, failed: true, error }));
            const policiesTask = loadPolicies(projectPath, project.id, item.pullRequestId)
              .then((value) => ({ value, failed: false, error: null as unknown }),
                (error: unknown) => ({ value: undefined, failed: true, error }));
            const pipelinesTask = loadPullRequestBuilds(projectPath, item)
              .then((value) => ({ value, failed: false, error: null as unknown }),
                (error: unknown) => ({ value: undefined, failed: true, error }));
            const [comments, statuses, policies, pipelines] = await Promise.all([commentsTask, statusesTask, policiesTask, pipelinesTask]);
            if (comments.failed) {
              detailErrors[index]!.push({ project: project.name, section: 'Commentaires PR', message: `!${item.pullRequestId} : ${message(comments.error)}` });
            }
            if (statuses.failed) {
              detailErrors[index]!.push({ project: project.name, section: 'Vérifications PR', message: `!${item.pullRequestId} : ${message(statuses.error)}` });
            }
            if (policies.failed) {
              detailErrors[index]!.push({ project: project.name, section: 'Politiques PR', message: `!${item.pullRequestId} : ${message(policies.error)}` });
            }
            if (pipelines.failed) {
              detailErrors[index]!.push({ project: project.name, section: 'Pipelines PR', message: `!${item.pullRequestId} : ${message(pipelines.error)}` });
            }
            const reviewer = item.reviewers?.find(({ id }) => id.toLowerCase() === identity.data.authenticatedUser.id.toLowerCase());
            const reviewerVotes = item.reviewers?.reduce((votes, reviewer) => {
              const vote = reviewer.vote ?? 0;
              if (vote === 10) votes.approved++;
              else if (vote === 5) votes.suggestions++;
              else if (vote === -5) votes.waitingForAuthor++;
              else if (vote === -10) votes.rejected++;
              else if (vote === 0) votes.noVote++;
              return votes;
            }, { approved: 0, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 0 });
            const authorId = item.createdBy?.id.toLowerCase();
            const countCreator = policies.value?.reviewers?.creatorVoteCounts ?? true;
            const approvalCount = item.reviewers
              ?.filter((candidate) => (candidate.vote ?? 0) >= 5 && (countCreator || candidate.id.toLowerCase() !== authorId)).length;
            items[index] = {
              id: item.pullRequestId,
              title: item.title,
              project: project.name,
              repository: item.repository.name,
              repositoryId: item.repository.id,
              url: `${ORGANIZATION}/${projectPath}/_git/${encodeURIComponent(item.repository.id)}/pullrequest/${item.pullRequestId}`,
              ...comments.value,
              createdByMe,
              reviewRequested,
              reviewerVote: reviewer?.vote ?? null,
              ...(reviewerVotes ? { reviewerVotes } : {}),
              ...(approvalCount !== undefined ? { approvalCount } : {}),
              ...(policies.value?.reviewers ? { requiredApprovals: policies.value.reviewers.requiredApprovals } : {}),
              ...(item.reviewers ? { requiredReviewers: item.reviewers.filter((candidate) => candidate.isRequired === true).map((candidate) => ({
                id: candidate.id,
                ...(candidate.displayName?.trim() ? { displayName: candidate.displayName.trim() } : {}),
                ...(candidate.isContainer !== undefined ? { isContainer: candidate.isContainer } : {}),
                ...(candidate.vote !== undefined ? { vote: candidate.vote } : {}),
              })) } : {}),
              ...(policies.value ? { requiredReviewerPolicies: policies.value.requiredReviewerPolicies } : {}),
              mergeStatus: item.mergeStatus ?? null,
              ...(item.isDraft !== undefined ? { isDraft: item.isDraft } : {}),
              ...(policies.value ? { policyStatus: policies.value.status, policyBlockers: policies.value.blockers } : {}),
              pipelinesAvailable: !pipelines.failed,
              ...(pipelines.value ? { pipelines: pipelines.value } : {}),
              ...(statuses.checks ? { checks: statuses.checks } : {}),
              checksAvailable: !statuses.failed,
            };
          }
        }));
        for (const errors of detailErrors) dashboard.errors.push(...errors);
        return items;
      })(),
    ]);

    if (workItems.status === 'fulfilled') dashboard.workItems.push(...workItems.value);
    else dashboard.errors.push({ project: project.name, section: 'Elements de travail', message: message(workItems.reason) });
    if (pullRequests.status === 'fulfilled') dashboard.pullRequests.push(...pullRequests.value);
    else dashboard.errors.push({ project: project.name, section: 'Pull requests', message: message(pullRequests.reason) });
    return dashboard;
  }

  const projectResults: AzureDashboard[] = new Array(projects.length);
  let nextProject = 0;
  await Promise.all(Array.from({ length: Math.min(PROJECT_CONCURRENCY, projects.length) }, async () => {
    while (nextProject < projects.length) {
      const index = nextProject++;
      projectResults[index] = await loadProject(projects[index]!);
    }
  }));
  const { customDisplayName, providerDisplayName, displayName: identityDisplayName } = identity.data.authenticatedUser;
  const displayName = [customDisplayName, providerDisplayName, identityDisplayName]
    .map((name) => name?.trim()).find(Boolean);
  const accountKey = createHash('sha256').update(identity.data.authenticatedUser.id).digest('hex');
  const dashboard: AzureDashboard = { accountKey, ...(displayName ? { displayName } : {}), workItems: [], contextParents: [], pullRequests: [], errors: [] };
  for (const result of projectResults) {
    dashboard.workItems.push(...result.workItems);
    dashboard.contextParents.push(...result.contextParents);
    dashboard.pullRequests.push(...result.pullRequests);
    dashboard.errors.push(...result.errors);
  }
  return dashboard;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
