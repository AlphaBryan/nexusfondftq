import { execa } from 'execa';
import { z } from 'zod';

const ORGANIZATION = 'https://fstq.visualstudio.com';
const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';
const PAGE_SIZE = 100;
const collection = <T extends z.ZodTypeAny>(item: T) => z.object({ value: z.array(item) });
const projectSchema = z.object({ id: z.string(), name: z.string() });
const workItemSchema = z.object({
  id: z.number(),
  fields: z.object({
    'System.Title': z.string(),
    'System.State': z.string(),
    'System.WorkItemType': z.string(),
  }),
});
const pullRequestSchema = z.object({
  pullRequestId: z.number(),
  title: z.string(),
  repository: z.object({ id: z.string(), name: z.string() }),
});
type Project = z.infer<typeof projectSchema>;

export interface AzureDashboard {
  workItems: Array<{ id: number; title: string; state: string; type: string; project: string; url: string }>;
  pullRequests: Array<{ id: number; title: string; project: string; repository: string; url: string }>;
  errors: Array<{ project: string; section: string; message: string }>;
}

async function getAccessToken(): Promise<string> {
  try {
    const result = await execa('az', [
      'account', 'get-access-token', '--resource', RESOURCE, '--query', 'accessToken', '--output', 'tsv',
    ], { timeout: 30000 });
    if (!result.stdout.trim()) throw new Error('Jeton vide');
    return result.stdout.trim();
  } catch {
    throw new Error("Impossible d'obtenir un jeton Azure DevOps. Verifie Azure CLI et connecte-toi avec `az login` au bon tenant.");
  }
}

export async function getAzureDashboard(
  tokenProvider: () => Promise<string> = getAccessToken,
  request: typeof fetch = fetch,
): Promise<AzureDashboard> {
  const token = await tokenProvider();

  async function call<T>(path: string, schema: z.ZodType<T>, body?: object): Promise<{ data: T; response: Response }> {
    const response = await request(`${ORGANIZATION}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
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

  const dashboard: AzureDashboard = { workItems: [], pullRequests: [], errors: [] };
  for (const project of projects) {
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
            { ids: ids.slice(i, i + 200), fields: ['System.Title', 'System.State', 'System.WorkItemType'], errorPolicy: 'Fail' },
          );
          items.push(...batch.data.value.map((item) => ({
            id: item.id,
            title: item.fields['System.Title'],
            state: item.fields['System.State'],
            type: item.fields['System.WorkItemType'],
            project: project.name,
            url: `${ORGANIZATION}/${projectPath}/_workitems/edit/${item.id}`,
          })));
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
          items.push(...page.data.value.map((item) => ({
            id: item.pullRequestId,
            title: item.title,
            project: project.name,
            repository: item.repository.name,
            url: `${ORGANIZATION}/${projectPath}/_git/${encodeURIComponent(item.repository.id)}/pullrequest/${item.pullRequestId}`,
          })));
          if (page.data.value.length < PAGE_SIZE) break;
        }
        return items;
      })(),
    ]);

    if (workItems.status === 'fulfilled') dashboard.workItems.push(...workItems.value);
    else dashboard.errors.push({ project: project.name, section: 'Elements de travail', message: message(workItems.reason) });
    if (pullRequests.status === 'fulfilled') dashboard.pullRequests.push(...pullRequests.value);
    else dashboard.errors.push({ project: project.name, section: 'Pull requests', message: message(pullRequests.reason) });
  }
  return dashboard;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
