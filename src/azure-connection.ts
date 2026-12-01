import { AsyncEntry } from '@napi-rs/keyring';
import { execa } from 'execa';
import { z } from 'zod';

const ORGANIZATION = 'https://fstq.visualstudio.com';
const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';
const savedConnectionSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('cli') }),
  z.object({ method: z.literal('none') }),
  z.object({ method: z.literal('pat'), token: z.string().min(1) }),
]);
type SavedConnection = z.infer<typeof savedConnectionSchema>;
export type ConnectionMethod = SavedConnection['method'];

interface CredentialStore {
  getPassword(): Promise<string | null>;
  setPassword(value: string): Promise<void>;
}

function credentialStore(): CredentialStore {
  try {
    return new AsyncEntry('copilot-hub-azure-devops-fstq', 'connection', { linux: { store: 'secret-service' } });
  } catch {
    throw new Error("Le coffre sécurisé du système est inaccessible. Vérifie qu'il est disponible et déverrouillé.");
  }
}

async function cliAuthorization(): Promise<string> {
  try {
    const result = await execa('az', [
      'account', 'get-access-token', '--resource', RESOURCE, '--query', 'accessToken', '--output', 'tsv',
    ], { timeout: 30000 });
    if (!result.stdout.trim()) throw new Error('Jeton vide');
    return `Bearer ${result.stdout.trim()}`;
  } catch {
    throw new Error("Connexion Azure CLI indisponible. Installe Azure CLI et lance `az login --allow-no-subscriptions`, puis réessaie.");
  }
}

export async function validateAzureAuthorization(authorization: string, request: typeof fetch = fetch): Promise<void> {
  const response = await request(`${ORGANIZATION}/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1`, {
    headers: { Authorization: authorization, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Connexion Azure DevOps refusée (HTTP ${response.status}).`);
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) throw new Error('Connexion Azure DevOps refusée : réponse inattendue.');
  const data: unknown = await response.json();
  if (!z.object({ authenticatedUser: z.object({ id: z.string().uuid() }) }).safeParse(data).success) {
    throw new Error('Connexion Azure DevOps refusée : identité introuvable.');
  }
}

export class AzureConnection {
  constructor(
    private readonly store: () => CredentialStore = credentialStore,
    private readonly getCliAuthorization: () => Promise<string> = cliAuthorization,
    private readonly validate: (authorization: string) => Promise<void> = validateAzureAuthorization,
  ) {}

  private async read(): Promise<SavedConnection> {
    let value: string | null;
    try {
      value = await this.store().getPassword();
    } catch {
      throw new Error("Impossible de lire le coffre sécurisé du système. Vérifie qu'il est disponible et déverrouillé.");
    }
    if (value === null) return { method: 'cli' };
    try {
      return savedConnectionSchema.parse(JSON.parse(value) as unknown);
    } catch {
      throw new Error('La connexion enregistrée est invalide. Reconfigure-la dans Compte et connexions.');
    }
  }

  private async save(connection: SavedConnection): Promise<void> {
    try {
      await this.store().setPassword(JSON.stringify(connection));
    } catch {
      throw new Error("Impossible d'enregistrer la connexion dans le coffre sécurisé du système.");
    }
  }

  async method(): Promise<ConnectionMethod> {
    return (await this.read()).method;
  }

  async authorization(): Promise<string> {
    const connection = await this.read();
    if (connection.method === 'none') throw new Error('Connecte Azure DevOps dans Compte et connexions.');
    return connection.method === 'pat'
      ? `Basic ${Buffer.from(`:${connection.token}`).toString('base64')}`
      : this.getCliAuthorization();
  }

  async connectCli(): Promise<void> {
    const authorization = await this.getCliAuthorization();
    await this.validate(authorization);
    await this.save({ method: 'cli' });
  }

  async connectPat(token: string): Promise<void> {
    const normalized = token.trim();
    if (!normalized || normalized.length > 1024 || /[\r\n]/.test(normalized)) throw new Error('Le jeton personnel est invalide.');
    await this.validate(`Basic ${Buffer.from(`:${normalized}`).toString('base64')}`);
    await this.save({ method: 'pat', token: normalized });
  }

  async disconnect(): Promise<void> {
    await this.save({ method: 'none' });
  }
}

export const azureConnection = new AzureConnection();
