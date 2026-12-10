import { AsyncEntry } from '@napi-rs/keyring';
import { execa } from 'execa';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { cliEnvironment, terminateCli } from './azure-portal.js';
import { AZURE_ORGANIZATION } from './config.js';

const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';
const HUB_CLI_DIRECTORY = join(homedir(), '.nexus-fondftq', 'azure-devops');
const savedConnectionSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('cli'), tenantId: z.string().uuid().optional() }),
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

async function cliAuthorization(tenantId?: string): Promise<CliAuthorization> {
  try {
    const result = await execa('az', [
      'account', 'get-access-token', '--resource', RESOURCE, ...(tenantId ? ['--tenant', tenantId] : []), '--output', 'json',
    ], { timeout: 30000, ...(tenantId ? { env: cliEnvironment(HUB_CLI_DIRECTORY) } : {}) });
    const token = z.object({
      accessToken: z.string().trim().min(1),
      expires_on: z.number().int().positive().optional(),
    }).parse(JSON.parse(result.stdout) as unknown);
    return {
      authorization: `Bearer ${token.accessToken}`,
      ...(token.expires_on ? { expiresAt: token.expires_on * 1000 } : {}),
    };
  } catch {
    throw new Error(tenantId
      ? 'La session Microsoft utilisée par Dragon Slayers Board est indisponible. Vérifie Azure CLI, puis reconnecte-toi avec « Se connecter avec Microsoft ».'
      : "Connexion Azure CLI indisponible. Vérifie son installation et reconnecte-toi avec `az login --allow-no-subscriptions` dans le tenant Azure DevOps, puis réessaie.");
  }
}

function challengeTenant(response: Response): string | undefined {
  const challenge = response.headers.get('www-authenticate') ?? '';
  return /\bauthorization_uri="?https:\/\/login\.microsoftonline\.com\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?=["/\s,]|$)/i.exec(challenge)?.[1];
}

async function organizationTenant(signal?: AbortSignal): Promise<string> {
  const response = await fetch(`${AZURE_ORGANIZATION}/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1`, {
    headers: { Accept: 'application/json', 'X-TFS-FedAuthRedirect': 'Suppress' },
    redirect: 'manual',
    signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
  });
  const tenant = response.status === 401 ? challengeTenant(response) : undefined;
  if (!tenant || !z.string().uuid().safeParse(tenant).success) {
    throw new Error('Impossible de déterminer le tenant Microsoft de l’organisation Azure DevOps. Réessaie ou contacte ton administrateur.');
  }
  return tenant;
}

async function browserLogin(tenantId: string, signal?: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(10 * 60_000);
  const cancellation = AbortSignal.any([timeout, ...(signal ? [signal] : [])]);
  let stop: (() => void) | undefined;
  let termination: Promise<void> | undefined;
  try {
    cancellation.throwIfAborted();
    const child = execa('az', ['login', '--tenant', tenantId, '--allow-no-subscriptions', '--output', 'json'], {
      env: cliEnvironment(HUB_CLI_DIRECTORY), windowsHide: true, stdin: 'ignore',
    });
    const interrupted = new Promise<never>((_resolve, reject) => {
      stop = () => {
        termination = child.pid ? terminateCli(child.pid) : Promise.resolve();
        void termination.then(() => reject(new Error('La connexion Microsoft a expiré. Réessaie.')),
          () => reject(new Error('Impossible d’arrêter Azure CLI. Ferme sa connexion Microsoft puis réessaie.')));
      };
      cancellation.addEventListener('abort', stop, { once: true });
    });
    await Promise.race([child, interrupted]);
    cancellation.throwIfAborted();
  } catch (error) {
    if (cancellation.aborted) {
      if (termination) {
        try { await termination; }
        catch { throw new Error('Impossible d’arrêter Azure CLI. Ferme sa connexion Microsoft puis réessaie.'); }
      }
      throw new Error(timeout.aborted ? 'La connexion Microsoft a expiré. Réessaie.' : 'Connexion Microsoft annulée.');
    }
    const code = typeof error === 'object' && error !== null && 'stderr' in error && typeof error.stderr === 'string'
      ? error.stderr.match(/\bAADSTS\d+\b/)?.[0] : undefined;
    throw new Error(code
      ? `Microsoft a refusé la connexion (${code}). Vérifie les conditions d’accès de ton organisation.`
      : 'Connexion Microsoft impossible. Vérifie Azure CLI et termine la connexion dans le navigateur, puis réessaie.');
  } finally {
    if (stop) cancellation.removeEventListener('abort', stop);
  }
}

export async function validateAzureAuthorization(authorization: string, request: typeof fetch = fetch): Promise<void> {
  const response = await request(`${AZURE_ORGANIZATION}/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1`, {
    headers: { Authorization: authorization, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    if (response.status === 401 && authorization.startsWith('Bearer ')) {
      const tenant = challengeTenant(response);
      const login = tenant
        ? `az login --tenant ${tenant} --allow-no-subscriptions`
        : 'az login --allow-no-subscriptions';
      throw new Error(`Connexion Azure DevOps refusée (HTTP 401). Utilise « Se connecter avec Microsoft » avec le compte autorisé, ou reconnecte la CLI existante dans un terminal : ${login}. Si le refus persiste, vérifie ton accès à l’organisation.`);
    }
    throw new Error(`Connexion Azure DevOps refusée (HTTP ${response.status}).`);
  }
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
    private readonly getCliAuthorization: (tenantId?: string) => Promise<string | CliAuthorization> = cliAuthorization,
    private readonly validate: (authorization: string) => Promise<void> = validateAzureAuthorization,
    private readonly getOrganizationTenant: (signal?: AbortSignal) => Promise<string> = organizationTenant,
    private readonly loginBrowser: (tenantId: string, signal?: AbortSignal) => Promise<void> = browserLogin,
  ) {}

  private clearCliAuthorization(): void {
    this.cliCache = null;
    this.cliRequest = null;
  }

  private loadCliAuthorization(tenantId?: string): Promise<string> {
    if (this.cliCache && Date.now() < this.cliCache.expiresAt) return Promise.resolve(this.cliCache.authorization);
    if (this.cliRequest) return this.cliRequest;
    this.cliCache = null;
    const pending = this.getCliAuthorization(tenantId).then((result) => {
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
      : await this.loadCliAuthorization(connection.tenantId);
    await this.validate(authorization);
    return { method: connection.method, connected: true };
  }

  async authorization(): Promise<string> {
    const connection = await this.read();
    if (connection.method === 'none') throw new Error('Connecte Azure DevOps dans Compte et connexions.');
    return connection.method === 'pat'
      ? `Basic ${Buffer.from(`:${connection.token}`).toString('base64')}`
      : this.loadCliAuthorization(connection.tenantId);
  }

  async connectCli(): Promise<void> {
    this.clearCliAuthorization();
    const authorization = await this.loadCliAuthorization();
    await this.validate(authorization);
    await this.save({ method: 'cli' });
  }

  async connectBrowser(closePrevious: () => Promise<void> = async () => {}): Promise<void> {
    const controller = new AbortController();
    const closing = closePrevious().then(
      () => ({ ok: true as const }),
      (error: unknown) => { controller.abort(); return { ok: false as const, error }; },
    );
    try {
      const tenantId = await this.getOrganizationTenant(controller.signal);
      controller.signal.throwIfAborted();
      await this.loginBrowser(tenantId, controller.signal);
      controller.signal.throwIfAborted();
      const credential = await this.getCliAuthorization(tenantId);
      await this.validate(typeof credential === 'string' ? credential : credential.authorization);
      const result = await closing;
      if (!result.ok) throw result.error;
      await this.save({ method: 'cli', tenantId });
      this.clearCliAuthorization();
    } catch (error) {
      const result = await closing;
      if (!result.ok) {
        if (error instanceof Error && error.message.startsWith('Impossible d’arrêter Azure CLI')) {
          throw new Error(`${String(result.error)}. ${error.message}`);
        }
        throw result.error;
      }
      throw error;
    }
  }

  async connectPat(token: string): Promise<void> {
    const normalized = token.trim();
    if (!normalized || normalized.length > 1024 || /[\r\n]/.test(normalized)) throw new Error('Le jeton personnel est invalide.');
    await this.validate(`Basic ${Buffer.from(`:${normalized}`).toString('base64')}`);
    await this.save({ method: 'pat', token: normalized });
    this.clearCliAuthorization();
  }

  async disconnect(): Promise<void> {
    const connection = await this.read();
    if (connection.method === 'cli' && connection.tenantId) {
      try {
        await execa('az', ['logout'], {
          env: cliEnvironment(HUB_CLI_DIRECTORY), timeout: 30000, windowsHide: true, stdin: 'ignore',
        });
      } catch {
        throw new Error('Impossible de déconnecter le profil Azure CLI utilisé par Dragon Slayers Board. Vérifie Azure CLI et réessaie.');
      }
    }
    await this.save({ method: 'none' });
    this.clearCliAuthorization();
  }
}

export const azureConnection = new AzureConnection();
