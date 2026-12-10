import { z } from 'zod';
import { azureConnection } from './azure-connection.js';

export const AZURE_ORGANIZATION = 'https://fstq.visualstudio.com';
export const AZURE_RELEASE_ORGANIZATION = 'https://vsrm.dev.azure.com/fstq';

export async function createAzureClient(
  authorizationProvider: () => Promise<string> = () => azureConnection.authorization(),
  request: typeof fetch = fetch,
  organization: typeof AZURE_ORGANIZATION | typeof AZURE_RELEASE_ORGANIZATION = AZURE_ORGANIZATION,
) {
  const authorization = await authorizationProvider();
  async function response(path: string, accept: string, body?: object): Promise<Response> {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Chemin Azure DevOps invalide.');
    const result = await request(`${organization}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: authorization, Accept: accept, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!result.ok) {
      const reconnect = result.status === 401 ? '. Ouvre l’onglet Connexions et reconnecte-toi à Azure DevOps.' : '';
      throw new Error(`Azure DevOps : erreur HTTP ${result.status}${reconnect}`);
    }
    return result;
  }
  async function call<S extends z.ZodTypeAny>(path: string, schema: S, body?: object): Promise<{ data: z.output<S>; response: Response }> {
    const result = await response(path, 'application/json', body);
    const parsed = schema.safeParse(await result.json() as unknown);
    if (!parsed.success) throw new Error('Azure DevOps : reponse inattendue');
    return { data: parsed.data, response: result };
  }
  return { call, response };
}
