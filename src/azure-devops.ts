import { z } from 'zod';
import { azureConnection } from './azure-connection.js';

const ORGANIZATION = 'https://fstq.visualstudio.com';
const PAGE_SIZE = 100;
const PROJECT_CONCURRENCY = 4;
const collection = <T extends z.ZodTypeAny>(item: T) => z.object({ value: z.array(item) });
const projectSchema = z.object({ id: z.string(), name: z.string() });
const workItemSchema = z.object({
  id: z.number(),
  fields: z.object({
    'System.Title': z.string(),
    'System.State': z.string(),
    'System.WorkItemType': z.string(),
    'System.ChangedDate': z.string(),
    'System.Parent': z.number().optional(),
    'System.TeamProject': z.string().optional(),
  }),
});
const pullRequestSchema = z.object({
  pullRequestId: z.number(),
  title: z.string(),
  repository: z.object({ id: z.string(), name: z.string() }),
});
const prThreadSchema = z.object({
  comments: z.array(z.object({ commentType: z.string().optional(), isDeleted: z.boolean().optional() })).default([]),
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
  parentId?: number;
}

export interface AzureDashboard {
  workItems: WorkItem[];
  contextParents: WorkItem[];
  pullRequests: Array<{
    id: number;
    title: string;
    project: string;
    repository: string;
    url: string;
    commentCount: number;
  }>;
  errors: Array<{ project: string; section: string; message: string }>;
}

export async function getAzureDashboard(
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
): Promise<AzureDashboard> {
  const authorization = await authorizationProvider();

  async function call<T>(path: string, schema: z.ZodType<T>, body?: object): Promise<{ data: T; response: Response }> {
    const response = await request(`${ORGANIZATION}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`Azure DevOps : erreur HTTP ${response.status}`);
    const json: unknown = await response.json();
    const result = schema.safeParse(json);
    if (!result.success) throw new Error('Azure DevOps : reponse inattendue');
    return { data: result.data, response };
  }

  async function countComments(projectPath: string, repositoryId: string, pullRequestId: number): Promise<number> {
    try {
      const threads = await call(
        `/${projectPath}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${pullRequestId}/threads?api-version=7.1`,
        collection(prThreadSchema),
      );
      return threads.data.value.reduce(
        (sum, thread) => sum + (thread.comments ?? []).filter((c) => c.commentType !== 'system' && !c.isDeleted).length,
        0,
      );
    } catch {
      return 0;
    }
  }

  const identity = await call(
    '/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1',
    z.object({ authenticatedUser: z.object({ id: z.string().uuid() }) }),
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
              fields: ['System.Title', 'System.State', 'System.WorkItemType', 'System.ChangedDate', 'System.Parent'],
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
            parentId: item.fields['System.Parent'],
          })));
        }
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
                fields: ['System.Title', 'System.State', 'System.WorkItemType', 'System.ChangedDate', 'System.TeamProject'],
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
              });
            }
          } catch (error) {
            dashboard.errors.push({ project: project.name, section: 'Parents des tâches', message: message(error) });
          }
        }
        return items;
      })(),
      (async () => {
        const items: AzureDashboard['pullRequests'] = [];
        for (let skip = 0; ; skip += PAGE_SIZE) {
          const params = new URLSearchParams({
            'api-version': '7.1',
            'searchCriteria.creatorId': identity.data.authenticatedUser.id,
            'searchCriteria.status': 'active',
            '$top': String(PAGE_SIZE),
            '$skip': String(skip),
          });
          const page = await call(`/${projectPath}/_apis/git/pullrequests?${params}`, collection(pullRequestSchema));
          const withCounts = await Promise.all(
            page.data.value.map(async (item) => ({
              id: item.pullRequestId,
              title: item.title,
              project: project.name,
              repository: item.repository.name,
              url: `${ORGANIZATION}/${projectPath}/_git/${encodeURIComponent(item.repository.id)}/pullrequest/${item.pullRequestId}`,
              commentCount: await countComments(projectPath, item.repository.id, item.pullRequestId),
            })),
          );
          items.push(...withCounts);
          if (page.data.value.length < PAGE_SIZE) break;
        }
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
  const dashboard: AzureDashboard = { workItems: [], contextParents: [], pullRequests: [], errors: [] };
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
