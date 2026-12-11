import { defineTool } from '@microsoft/copilot-sdk';
import { execa } from 'execa';
import { z } from 'zod';
import type { AzurePortalCliAccess } from './azure-portal.js';

const resourceName = z.string().trim().min(1).max(200).refine((value) =>
  value !== '.' && value !== '..' && !/[\\/]/.test(value) && ![...value].some((char) => char.charCodeAt(0) < 32));
const inputSchema = z.object({ group: resourceName, app: resourceName, slot: resourceName.optional() }).strict();
const appSchema = z.object({ name: z.string().nullable(), state: z.string().nullable() });
const deploymentSchema = z.array(z.object({
  active: z.boolean(), status: z.union([z.number(), z.string()]).nullable(), endTime: z.string().nullable(),
  message: z.string().nullable(),
}));
const metadataSchema = z.object({
  commitId: z.string().max(200).optional(), branch: z.string().max(500).optional(),
  buildId: z.union([z.string().max(200), z.number()]).optional(), buildNumber: z.string().max(200).optional(),
  slotName: z.string().max(200).optional(), repository: z.string().max(200).optional(),
});

export type AzureCommand = (args: string[], env: Record<string, string>, signal: AbortSignal) => Promise<string>;

export const runAzure: AzureCommand = async (args, env, signal) => {
  try {
    const result = await execa('az', args, { env, cancelSignal: signal, timeout: 30000, windowsHide: true });
    return result.stdout;
  } catch (error) {
    signal.throwIfAborted();
    const stderr = typeof error === 'object' && error !== null && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
    const code = /\b(AuthorizationFailed|Forbidden|ResourceNotFound|SubscriptionNotFound|InvalidAuthenticationToken)\b/i.exec(stderr)?.[1];
    const exitCode = typeof error === 'object' && error !== null && 'exitCode' in error && typeof error.exitCode === 'number' ? error.exitCode : undefined;
    throw new Error(`Lecture Azure ARM impossible${code ? ` : ${code}` : exitCode !== undefined ? ` (code ${exitCode})` : ''}. Vérifie les droits, la connexion et la cible.`);
  }
};

function parseJson(output: string): unknown {
  try { return JSON.parse(output) as unknown; }
  catch { throw new Error('Azure ARM : réponse JSON invalide.'); }
}

export async function readActiveFunctionDeployment(
  raw: unknown, azure: AzurePortalCliAccess, signal: AbortSignal, run: AzureCommand = runAzure,
) {
  const input = inputSchema.parse(raw);
  if (!azure.connected) throw new Error(`Session Azure Portal indisponible : ${azure.reason}`);
  signal.throwIfAborted();
  const base = `https://management.azure.com/subscriptions/${encodeURIComponent(azure.subscriptionId)}`
    + `/resourceGroups/${encodeURIComponent(input.group)}/providers/Microsoft.Web/sites/${encodeURIComponent(input.app)}`
    + (input.slot && input.slot.toLowerCase() !== 'production' ? `/slots/${encodeURIComponent(input.slot)}` : '');
  const rest = async (url: string, query: string) => {
    const output = await run(['rest', '--method', 'get', '--subscription', azure.subscriptionId, '--url', url,
      '--query', query, '--output', 'json', '--only-show-errors'], azure.env, signal);
    signal.throwIfAborted();
    return parseJson(output);
  };
  const app = appSchema.parse(await rest(`${base}?api-version=2024-04-01`, '{name:name,state:properties.state}'));
  const records: z.infer<typeof deploymentSchema> = [];
  let next: string | null = `${base}/deployments?api-version=2024-04-01`;
  const seen = new Set<string>();
  while (next) {
    const url = new URL(next);
    if (url.protocol !== 'https:' || url.host !== 'management.azure.com'
      || url.pathname !== `${new URL(base).pathname}/deployments` || url.username || url.password || seen.has(url.href)) {
      throw new Error('Azure ARM : lien de pagination invalide.');
    }
    if (seen.size >= 100) throw new Error('Azure ARM : pagination des déploiements incomplète.');
    seen.add(url.href);
    const page = z.object({ records: deploymentSchema, nextLink: z.string().nullable() }).parse(await rest(url.href,
      '{records:value[?properties.active==`true`].{active:properties.active,status:properties.status,endTime:properties.end_time,message:properties.message},nextLink:nextLink}'));
    records.push(...page.records);
    next = page.nextLink;
  }
  if (records.length !== 1 || !records[0]?.active) {
    return { app, slot: input.slot ?? 'production', activeDeployment: null,
      limitation: `${records.length} déploiement(s) actif(s) trouvé(s) : une entrée unique est nécessaire.` };
  }
  const active = records[0];
  let metadata: z.infer<typeof metadataSchema> | undefined;
  if (active.message) {
    try { metadata = metadataSchema.parse(JSON.parse(active.message) as unknown); }
    catch (error) {
      if (!(error instanceof SyntaxError) && !(error instanceof z.ZodError)) throw error;
    }
  }
  return {
    app, slot: input.slot ?? 'production',
    activeDeployment: { status: active.status, endTime: active.endTime, ...(metadata ? { metadata } : {}) },
    limitation: metadata && Object.keys(metadata).length > 0
      ? 'Métadonnées Azure du déploiement actif ; elles ne prouvent pas le contenu du binaire en cours d’exécution.'
      : 'Métadonnées de provenance absentes ou illisibles ; le contenu brut n’est pas affiché.',
  };
}

export function activeFunctionDeploymentTool(azure: AzurePortalCliAccess, signal: AbortSignal) {
  return defineTool('read_active_function_deployment', {
    description: 'Lire les métadonnées non sensibles du déploiement actif d’une Function App ou de son slot. Utiliser uniquement après identification du groupe et de la Function App de l’environnement demandé. La connexion Azure Portal du hub et son abonnement sont utilisés, sans changer l’abonnement par défaut.',
    parameters: {
      type: 'object',
      properties: {
        group: { type: 'string', description: 'Groupe de ressources Azure exact.' },
        app: { type: 'string', description: 'Nom exact de la Function App.' },
        slot: { type: 'string', description: 'Slot exact ; omis ou production pour la racine.' },
      },
      required: ['group', 'app'], additionalProperties: false,
    },
    skipPermission: true,
    handler: (input) => readActiveFunctionDeployment(input, azure, signal),
  });
}
