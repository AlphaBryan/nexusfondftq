import { z } from 'zod';
import { AZURE_ORGANIZATION, createAzureClient } from './azure-client.js';

const artifact = z.tuple([z.guid(), z.guid(), z.coerce.number().int().positive()]);
export function parsePullRequestArtifact(relation: { rel: string; url: string }) {
  const match = relation.rel === 'ArtifactLink' && relation.url.match(/^vstfs:\/\/\/Git\/PullRequestId\/(.+)$/i);
  if (!match) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(match[1]!); }
  catch { return { error: 'mal encodé' as const }; }
  const parsed = artifact.safeParse(decoded.split('/'));
  if (!parsed.success) return { error: 'invalide' as const };
  const [project, repository, id] = parsed.data;
  return { project: project.toLowerCase(), repository: repository.toLowerCase(), id };
}
const itemSchema = z.object({
  id: z.number(),
  relations: z.array(z.object({ rel: z.string(), url: z.string() })).optional(),
});
const prSchema = z.object({
  pullRequestId: z.number().int().positive().safe(),
  title: z.string(),
  status: z.string().optional(),
  repository: z.object({
    id: z.guid(), name: z.string().optional(),
    project: z.object({ id: z.guid(), name: z.string().optional() }),
  }),
});

/** Lit les ArtifactLink du ticket, jamais l'URL de relation comme destination HTTP. */
export async function getLinkedPullRequests(
  id: number, request: typeof fetch = fetch, authorizationProvider?: () => Promise<string>,
) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Numéro d’élément de travail invalide.');
  const { call } = await createAzureClient(authorizationProvider, request);
  const item = (await call(`/_apis/wit/workitems/${id}?$expand=relations&api-version=7.1`, itemSchema)).data;
  if (item.id !== id) throw new Error('Élément de travail Azure inattendu.');
  const links = new Map<string, { project: string; repository: string; id: number }>();
  for (const relation of item.relations ?? []) {
    const link = parsePullRequestArtifact(relation);
    if (!link) {
      if (/^vstfs:\/\/\/Git\/PullRequestId\//i.test(relation.url) && relation.rel === 'ArtifactLink') {
        throw new Error('Lien de PR Azure invalide. Vérifie les relations dans Azure DevOps.');
      }
      continue;
    }
    if ('error' in link) throw new Error(`Lien de PR Azure ${link.error}. Vérifie les relations dans Azure DevOps.`);
    if (!Number.isSafeInteger(link.id)) {
      throw new Error('Lien de PR Azure invalide. Vérifie les relations dans Azure DevOps.');
    }
    links.set(`${link.project}/${link.repository}/${link.id}`, link);
  }
  const values = [...links.values()];
  const results: Array<{ id: number; title: string; status?: string; repository?: string; project?: string; url: string }> = new Array(values.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      const link = values[index]!;
      const pr = (await call(`/${link.project}/_apis/git/repositories/${link.repository}/pullRequests/${link.id}?api-version=7.1`, prSchema)).data;
      if (pr.pullRequestId !== link.id || pr.repository.id.toLowerCase() !== link.repository
        || pr.repository.project.id.toLowerCase() !== link.project) throw new Error('PR Azure inattendue pour cette relation.');
      results[index] = {
        id: pr.pullRequestId, title: pr.title, status: pr.status,
        repository: pr.repository.name, project: pr.repository.project.name,
        url: `${AZURE_ORGANIZATION}/${link.project}/_git/${link.repository}/pullrequest/${link.id}`,
      };
    }
  }));
  return results;
}
