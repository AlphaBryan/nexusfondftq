import { z } from 'zod';
import { AZURE_ORGANIZATION } from './azure-client.js';
import { azureConnection } from './azure-connection.js';
import { effortFields, nonNegativeHours } from './azure-effort.js';

export const subtaskSchema = z.object({
  title: z.string().trim().min(1).max(255),
  assignToMe: z.boolean(),
  originalEstimate: nonNegativeHours.optional(),
}).strict();
export type SubtaskInput = z.infer<typeof subtaskSchema>;

const parentSchema = z.object({
  id: z.number().int().positive(),
  fields: z.object({
    'System.TeamProject': z.string().min(1),
    'System.AreaPath': z.string().min(1),
    'System.IterationPath': z.string().min(1),
  }),
});
const identitySchema = z.object({ authenticatedUser: z.object({
  id: z.string().uuid(),
  properties: z.object({ Account: z.object({ $value: z.string().trim().min(1) }) }),
}) });
const createdSchema = z.object({
  id: z.number().int().positive().safe(),
  fields: z.object({ 'System.AssignedTo': z.unknown().optional() }).optional(),
});
const assignedSchema = z.object({ id: z.string().uuid() });

export class AzureSubtaskError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function createAzureSubtask(
  parentId: number, project: string, input: SubtaskInput,
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
): Promise<{ id: number; url: string; assignmentConfirmed: boolean | null }> {
  const parsed = subtaskSchema.safeParse(input);
  if (!Number.isSafeInteger(parentId) || parentId <= 0 || !project.trim() || !parsed.success) {
    throw new AzureSubtaskError('Sous-tâche invalide.', 400);
  }
  const authorization = await authorizationProvider();
  const headers = { Authorization: authorization, Accept: 'application/json' };
  const parentUrl = `${AZURE_ORGANIZATION}/_apis/wit/workitems/${parentId}`;
  const parentResponse = await request(`${parentUrl}?fields=System.TeamProject%2CSystem.AreaPath%2CSystem.IterationPath&api-version=7.1`, {
    headers, redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!parentResponse.ok) throw new AzureSubtaskError(`Lecture du parent impossible : HTTP ${parentResponse.status}.`, 502);
  const parent = parentSchema.safeParse(await parentResponse.json() as unknown);
  if (!parent.success || parent.data.id !== parentId || parent.data.fields['System.TeamProject'].toLowerCase() !== project.toLowerCase()) {
    throw new AzureSubtaskError('Le parent ou son projet ne correspond plus au tableau de bord. Actualise avant de réessayer.', 409);
  }
  let identity: { id: string; account: string } | undefined;
  if (parsed.data.assignToMe) {
    const identityResponse = await request(`${AZURE_ORGANIZATION}/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1`, {
      headers, redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    if (!identityResponse.ok) throw new AzureSubtaskError(`Identification Azure DevOps impossible : HTTP ${identityResponse.status}.`, 502);
    const current = identitySchema.safeParse(await identityResponse.json() as unknown);
    if (!current.success) throw new AzureSubtaskError('Identité Azure DevOps indisponible ; impossible d’assigner la sous-tâche.', 502);
    identity = {
      id: current.data.authenticatedUser.id,
      account: current.data.authenticatedUser.properties.Account.$value,
    };
  }
  const operations: Array<{ op: string; path: string; value: unknown }> = [
    { op: 'add', path: '/fields/System.Title', value: parsed.data.title },
    { op: 'add', path: '/fields/System.AreaPath', value: parent.data.fields['System.AreaPath'] },
    { op: 'add', path: '/fields/System.IterationPath', value: parent.data.fields['System.IterationPath'] },
    { op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Hierarchy-Reverse', url: parentUrl } },
  ];
  if (identity) operations.push({ op: 'add', path: '/fields/System.AssignedTo', value: identity.account });
  if (parsed.data.originalEstimate !== undefined) {
    operations.push(
      { op: 'add', path: `/fields/${effortFields.originalEstimate}`, value: parsed.data.originalEstimate },
      { op: 'add', path: `/fields/${effortFields.remaining}`, value: parsed.data.originalEstimate },
      { op: 'add', path: `/fields/${effortFields.completed}`, value: 0 },
    );
  }
  let response: Response;
  try {
    response = await request(`${AZURE_ORGANIZATION}/${encodeURIComponent(project)}/_apis/wit/workitems/$Task?api-version=7.1`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json-patch+json' },
      body: JSON.stringify(operations), redirect: 'error', signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AzureSubtaskError('La réponse Azure DevOps est indisponible : la sous-tâche a peut-être été créée. Vérifie le parent dans Azure DevOps avant de réessayer.', 502);
  }
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      throw new AzureSubtaskError(`Création refusée par Azure DevOps (HTTP ${response.status}). Vérifie les permissions et les règles du projet.`, 409);
    }
    throw new AzureSubtaskError(`Azure DevOps a répondu HTTP ${response.status} : la sous-tâche a peut-être été créée. Vérifie le parent avant de réessayer.`, 502);
  }
  let data: unknown;
  try { data = await response.json() as unknown; }
  catch { throw new AzureSubtaskError('Azure DevOps a accepté la création mais sa réponse est invalide. Vérifie le parent avant de réessayer.', 502); }
  const created = createdSchema.safeParse(data);
  if (!created.success) throw new AzureSubtaskError('Azure DevOps a accepté la création mais sa réponse est invalide. Vérifie le parent avant de réessayer.', 502);
  let assignmentConfirmed: boolean | null = null;
  if (identity) {
    let assignedValue = created.data.fields?.['System.AssignedTo'];
    let readFields = false;
    if (!assignedSchema.safeParse(assignedValue).success) {
      try {
        const verification = await request(`${AZURE_ORGANIZATION}/_apis/wit/workitems/${created.data.id}?fields=System.AssignedTo&api-version=7.1`, {
          headers, redirect: 'error', signal: AbortSignal.timeout(30000),
        });
        if (verification.ok) {
          const verified = createdSchema.safeParse(await verification.json() as unknown);
          if (verified.success && verified.data.id === created.data.id && verified.data.fields) {
            assignedValue = verified.data.fields['System.AssignedTo'];
            readFields = true;
          }
        }
      } catch {
        // The task was created; a failed verification must not trigger another creation.
      }
    }
    const assigned = assignedSchema.safeParse(assignedValue);
    if (assigned.success) assignmentConfirmed = assigned.data.id.toLowerCase() === identity.id.toLowerCase();
    else if (readFields && assignedValue === undefined) assignmentConfirmed = false;
  }
  return {
    id: created.data.id, url: `${AZURE_ORGANIZATION}/${encodeURIComponent(project)}/_workitems/edit/${created.data.id}`,
    assignmentConfirmed,
  };
}
