import { z } from 'zod';
import { AZURE_ORGANIZATION } from './azure-client.js';
import { azureConnection } from './azure-connection.js';

export const effortFields = {
  originalEstimate: 'Microsoft.VSTS.Scheduling.OriginalEstimate',
  remaining: 'Microsoft.VSTS.Scheduling.RemainingWork',
  completed: 'Microsoft.VSTS.Scheduling.CompletedWork',
} as const;

export const nonNegativeHours = z.number().finite().nonnegative();
const hours = nonNegativeHours.nullable();
export const effortChangesSchema = z.object({
  originalEstimate: hours.optional(),
  remaining: hours.optional(),
  completed: hours.optional(),
}).strict().refine((value) => Object.keys(value).length > 0);
export type EffortChanges = z.infer<typeof effortChangesSchema>;

const workItemSchema = z.object({
  id: z.number().int().positive(),
  rev: z.number().int().positive().safe(),
  fields: z.object({
    'System.WorkItemType': z.string(),
    'System.Parent': z.number().int().positive().optional(),
    'System.ChangedDate': z.string().datetime({ offset: true }).optional(),
    'Microsoft.VSTS.Scheduling.OriginalEstimate': hours.optional(),
    'Microsoft.VSTS.Scheduling.RemainingWork': hours.optional(),
    'Microsoft.VSTS.Scheduling.CompletedWork': hours.optional(),
  }),
});

export class AzureEffortError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function updateAzureEffort(
  id: number,
  revision: number,
  changes: EffortChanges,
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
) {
  const parsedChanges = effortChangesSchema.safeParse(changes);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(revision) || revision <= 0 || !parsedChanges.success) {
    throw new AzureEffortError('Modification des heures invalide.', 400);
  }
  const authorization = await authorizationProvider();
  const path = `${AZURE_ORGANIZATION}/_apis/wit/workitems/${id}`;
  const selectedFields = ['System.WorkItemType', 'System.Parent', ...Object.values(effortFields)].join(',');
  const read = await request(`${path}?fields=${encodeURIComponent(selectedFields)}&api-version=7.1`, {
    headers: { Authorization: authorization, Accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!read.ok) throw new AzureEffortError(`Lecture Azure DevOps impossible : HTTP ${read.status}.`, 502);
  const current = workItemSchema.safeParse(await read.json() as unknown);
  if (!current.success || current.data.id !== id) throw new AzureEffortError('Réponse Azure DevOps invalide.', 502);
  if (current.data.fields['System.WorkItemType'].trim().toLowerCase() !== 'task' || !current.data.fields['System.Parent']) {
    throw new AzureEffortError('Les heures Azure sont modifiables uniquement sur une sous-tâche.', 409);
  }
  if (current.data.rev !== revision) throw new AzureEffortError('La sous-tâche a changé dans Azure DevOps. Actualise avant de réessayer.', 409);

  const operations: Array<{ op: string; path: string; value?: number }> = [{ op: 'test', path: '/rev', value: revision }];
  for (const key of Object.keys(effortFields) as Array<keyof typeof effortFields>) {
    const value = parsedChanges.data[key];
    if (value === undefined) continue;
    const previous = current.data.fields[effortFields[key]] ?? null;
    if (value === previous) continue;
    operations.push(value === null ? { op: 'remove', path: `/fields/${effortFields[key]}` } : { op: 'add', path: `/fields/${effortFields[key]}`, value });
  }
  if (operations.length === 1) return {
    revision: current.data.rev,
    originalEstimate: current.data.fields[effortFields.originalEstimate] ?? null,
    remaining: current.data.fields[effortFields.remaining] ?? null,
    completed: current.data.fields[effortFields.completed] ?? null,
  };
  let result: Response;
  try {
    result = await request(`${path}?api-version=7.1`, {
      method: 'PATCH',
      headers: { Authorization: authorization, Accept: 'application/json', 'Content-Type': 'application/json-patch+json' },
      body: JSON.stringify(operations), redirect: 'error', signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AzureEffortError('La réponse Azure DevOps est indisponible : la modification a peut-être été enregistrée. Actualise avant de réessayer.', 502);
  }
  if (!result.ok) {
    if (result.status === 409 || result.status === 412 || result.status === 400) {
      throw new AzureEffortError(`Azure DevOps a refusé la modification (HTTP ${result.status}). Actualise la sous-tâche et vérifie les valeurs.`, result.status === 409 || result.status === 412 ? 409 : 502);
    }
    throw new AzureEffortError(result.status === 401 || result.status === 403
      ? `Enregistrement Azure DevOps refusé : HTTP ${result.status}. Vérifie tes permissions.`
      : `Azure DevOps a répondu HTTP ${result.status} ; la modification a peut-être été enregistrée. Actualise avant de réessayer.`, 502);
  }
  const updated = workItemSchema.safeParse(await result.json() as unknown);
  if (!updated.success || updated.data.id !== id) throw new AzureEffortError('Azure DevOps a accepté la modification mais sa réponse est invalide. Actualise pour vérifier les valeurs.', 502);
  return {
    revision: updated.data.rev,
    originalEstimate: updated.data.fields[effortFields.originalEstimate] ?? null,
    remaining: updated.data.fields[effortFields.remaining] ?? null,
    completed: updated.data.fields[effortFields.completed] ?? null,
    updatedAt: updated.data.fields['System.ChangedDate'] ?? null,
  };
}
