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

interface CliAuthorization {
  authorization: string;
  expiresAt?: number;
}

async function cliAuthorization(): Promise<CliAuthorization> {
  try {
    const result = await execa('az', [
      'account', 'get-access-token', '--resource', RESOURCE, '--output', 'json',
    ], { timeout: 30000 });
    const token = z.object({
      accessToken: z.string().trim().min(1),
      expires_on: z.number().int().positive().optional(),
    }).parse(JSON.parse(result.stdout) as unknown);
    return {
      authorization: `Bearer ${token.accessToken}`,
      ...(token.expires_on ? { expiresAt: token.expires_on * 1000 } : {}),
    };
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
  private cliCache: { authorization: string; expiresAt: number } | null = null;
  private cliRequest: Promise<string> | null = null;

  constructor(
    private readonly store: () => CredentialStore = credentialStore,
    private readonly getCliAuthorization: () => Promise<string | CliAuthorization> = cliAuthorization,
    private readonly validate: (authorization: string) => Promise<void> = validateAzureAuthorization,
  ) {}

  private clearCliAuthorization(): void {
    this.cliCache = null;
    this.cliRequest = null;
  }

  private loadCliAuthorization(): Promise<string> {
    if (this.cliCache && Date.now() < this.cliCache.expiresAt) return Promise.resolve(this.cliCache.authorization);
    if (this.cliRequest) return this.cliRequest;
    this.cliCache = null;
    const pending = this.getCliAuthorization().then((result) => {
      const credential: CliAuthorization = typeof result === 'string' ? { authorization: result } : result;
      if (this.cliRequest === pending && credential.expiresAt && credential.expiresAt > Date.now() + 60_000) {
        this.cliCache = {
          authorization: credential.authorization,
          expiresAt: Math.min(credential.expiresAt - 60_000, Date.now() + 5 * 60_000),
        };
      }
      return credential.authorization;
    }).finally(() => {
      if (this.cliRequest === pending) this.cliRequest = null;
    });
    this.cliRequest = pending;
    return pending;
  }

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

  async status(): Promise<{ method: ConnectionMethod; connected: boolean }> {
    const connection = await this.read();
    if (connection.method === 'none') return { method: 'none', connected: false };
    const authorization = connection.method === 'pat'
      ? `Basic ${Buffer.from(`:${connection.token}`).toString('base64')}`
      : await this.loadCliAuthorization();
    await this.validate(authorization);
    return { method: connection.method, connected: true };
  }

  async authorization(): Promise<string> {
    const connection = await this.read();
    if (connection.method === 'none') throw new Error('Connecte Azure DevOps dans Compte et connexions.');
    return connection.method === 'pat'
      ? `Basic ${Buffer.from(`:${connection.token}`).toString('base64')}`
      : this.loadCliAuthorization();
  }

  async connectCli(): Promise<void> {
    this.clearCliAuthorization();
    const authorization = await this.loadCliAuthorization();
    await this.validate(authorization);
    await this.save({ method: 'cli' });
  }

  async connectPat(token: string): Promise<void> {
    const normalized = token.trim();
    if (!normalized || normalized.length > 1024 || /[\r\n]/.test(normalized)) throw new Error('Le jeton personnel est invalide.');
    await this.validate(`Basic ${Buffer.from(`:${normalized}`).toString('base64')}`);
    await this.save({ method: 'pat', token: normalized });
    this.clearCliAuthorization();
  }

  async disconnect(): Promise<void> {
    await this.save({ method: 'none' });
    this.clearCliAuthorization();
  }
}

export const azureConnection = new AzureConnection();
