import { execa } from 'execa';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const settingsSchema = z.object({ enabled: z.boolean(), subscriptionId: z.string().uuid().nullable() }).strict();
const accountsSchema = z.array(z.object({
  id: z.string().uuid(), name: z.string().min(1), tenantId: z.string().uuid(),
  state: z.string(), user: z.object({ name: z.string().min(1) }),
}));

export interface AzurePortalStatus {
  connected: boolean;
  subscriptionId: string | null;
  subscriptions: Array<{ id: string; name: string; tenantId: string; account: string }>;
  loginFlow?: { status: 'running' } | { status: 'failed'; error: string };
}

/** Session Azure CLI du hub, réutilisable par un autre processus (ex. vérification active Copilot). */
export type AzurePortalCliAccess =
  | { connected: true; env: Record<string, string>; account: string; subscriptionId: string; subscriptionName: string }
  | { connected: false; reason: string };

const accountSchema = z.object({ id: z.string().uuid(), name: z.string().min(1), user: z.object({ name: z.string().min(1) }) });

export function cliEnvironment(directory: string): Record<string, string> {
  return {
    AZURE_CONFIG_DIR: join(directory, 'cli'),
    AZURE_CORE_ENABLE_BROKER_ON_WINDOWS: 'false',
    AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off',
    AZURE_CORE_COLLECT_TELEMETRY: 'false',
    AZURE_EXTENSION_USE_DYNAMIC_INSTALL: 'no',
    AZURE_LOGGING_ENABLE_LOG_FILE: 'false',
    AZURE_CORE_NO_COLOR: 'true',
  };
}

interface LoginAttempt {
  status: 'running' | 'completed' | 'failed';
  error?: string;
  controller: AbortController;
  done: Promise<void>;
}

class AzurePortalStopError extends Error {}

export async function terminateCli(pid: number): Promise<void> {
  if (process.platform !== 'win32') {
    try { process.kill(pid, 'SIGTERM'); }
    catch (error) {
      if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH')) throw error;
    }
    return;
  }
  // Stop console descendants of az.cmd, but leave the Microsoft sign-in browser open.
  await execa('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    function Stop-AzureCli([int]$processId) {
      $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $processId" |
        Where-Object { $_.Name -in @('cmd.exe', 'python.exe', 'pythonw.exe', 'az.exe') })
      foreach ($child in $children) { Stop-AzureCli $child.ProcessId }
      if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
        Stop-Process -Id $processId -ErrorAction Stop
      }
    }
    Stop-AzureCli ${pid}
  `], { windowsHide: true, timeout: 15_000, stdin: 'ignore' });
}

function cliError(error: unknown): Error {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && error.code === 'ENOENT') return new Error('Azure CLI est introuvable. Installe Azure CLI, puis réessaie.');
    if ('timedOut' in error && error.timedOut) return new Error('Azure CLI a dépassé le délai autorisé. Réessaie la connexion.');
    if ('stderr' in error && typeof error.stderr === 'string') {
      const code = error.stderr.match(/\bAADSTS\d+\b/)?.[0];
      if (code) return new Error(`Microsoft a refusé la connexion Azure (${code}). Vérifie les conditions d’accès de ton organisation.`);
      if (/no subscriptions found/i.test(error.stderr)) return new Error('Aucun abonnement Azure accessible. Vérifie le compte et ses droits.');
    }
  }
  return new Error('La commande Azure CLI a échoué. Vérifie son installation et réessaie la connexion.');
}

export class AzurePortalConnection {
  private attempt: LoginAttempt | null = null;
  private changing = false;
  private disconnecting = false;
  private stopped = false;
  private readonly lifetime = new AbortController();

  constructor(private readonly directory = join(homedir(), '.nexus-fondftq', 'azure-portal')) {}

  private async run(args: string[], signal?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(args[0] === 'login' ? 10 * 60_000 : 30_000);
    const cancellation = AbortSignal.any([this.lifetime.signal, timeout, ...(signal ? [signal] : [])]);
    let stop: (() => void) | undefined;
    let termination: Promise<void> | undefined;
    try {
      cancellation.throwIfAborted();
      const child = execa('az', args, {
        env: cliEnvironment(this.directory),
        windowsHide: true, stdin: 'ignore',
      });
      const interrupted = new Promise<never>((_resolve, reject) => {
        stop = () => {
          termination = child.pid ? terminateCli(child.pid) : Promise.resolve();
          void termination.then(() => reject(new Error('Commande Azure interrompue.')),
            () => reject(new AzurePortalStopError('Impossible d’arrêter complètement Azure CLI. Ferme sa connexion Microsoft puis réessaie.')));
        };
        cancellation.addEventListener('abort', stop, { once: true });
      });
      const result = await Promise.race([child, interrupted]);
      cancellation.throwIfAborted();
      return result.stdout;
    } catch (error) {
      if (termination) {
        try { await termination; }
        catch { throw new AzurePortalStopError('Impossible d’arrêter complètement Azure CLI. Ferme sa connexion Microsoft puis réessaie.'); }
      }
      if (timeout.aborted) throw new Error('Azure CLI a dépassé le délai autorisé. Réessaie la connexion.');
      if (this.lifetime.signal.aborted) throw new Error('La connexion Azure Portal est arrêtée.');
      if (signal?.aborted) throw new Error('Connexion Azure annulée.');
      throw cliError(error);
    } finally {
      if (stop) cancellation.removeEventListener('abort', stop);
    }
  }

  private async settings(): Promise<z.infer<typeof settingsSchema>> {
    let value: string;
    try { value = await readFile(join(this.directory, 'connection.json'), 'utf8'); }
    catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
        return { enabled: false, subscriptionId: null };
      }
      throw new Error('Impossible de lire la configuration Azure Portal.');
    }
    try { return settingsSchema.parse(JSON.parse(value) as unknown); }
    catch { throw new Error('La configuration Azure Portal est invalide. Reconnecte ce compte.'); }
  }

  private async save(enabled: boolean, subscriptionId: string | null): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify({ enabled, subscriptionId }), { mode: 0o600 });
      await rename(temporary, join(this.directory, 'connection.json'));
    } finally { await rm(temporary, { force: true }); }
  }

  private async subscriptions(signal?: AbortSignal): Promise<AzurePortalStatus['subscriptions']> {
    const output = await this.run(['account', 'list', '--all', '--refresh', '--output', 'json'], signal);
    try {
      return accountsSchema.parse(JSON.parse(output) as unknown)
        .filter((account) => account.state === 'Enabled')
        .map((account) => ({ id: account.id, name: account.name, tenantId: account.tenantId, account: account.user.name }));
    } catch { throw new Error('Azure CLI a renvoyé une liste d’abonnements invalide. Reconnecte ce compte.'); }
  }

  private async verifySubscription(id: string): Promise<void> {
    const expires = await this.run([
      'account', 'get-access-token', '--subscription', id, '--resource', 'https://management.azure.com/',
      '--query', 'expires_on', '--output', 'tsv',
    ]);
    if (!/^\d+$/.test(expires.trim()) || !Number.isSafeInteger(Number(expires.trim())) || Number(expires.trim()) * 1000 <= Date.now()) {
      throw new Error('La session Azure n’est plus valide. Reconnecte ce compte.');
    }
  }

  async status(): Promise<AzurePortalStatus> {
    const empty = { connected: false, subscriptionId: null, subscriptions: [] };
    if (this.attempt?.status === 'running') return { ...empty, loginFlow: { status: 'running' } };
    if (this.attempt?.status === 'failed') {
      return { ...empty, loginFlow: { status: 'failed', error: this.attempt.error! } };
    }
    const settings = await this.settings();
    if (!settings.enabled) return empty;
    const subscriptions = await this.subscriptions();
    if (!subscriptions.length) throw new Error('Aucun abonnement Azure actif accessible. Reconnecte ce compte.');
    if (settings.subscriptionId) {
      if (!subscriptions.some(({ id }) => id === settings.subscriptionId)) {
        throw new Error('L’abonnement Azure sélectionné n’est plus accessible. Reconnecte ce compte.');
      }
      await this.verifySubscription(settings.subscriptionId);
    }
    return { connected: true, subscriptions, subscriptionId: settings.subscriptionId };
  }

  /**
   * Donne l'environnement Azure CLI de la connexion Azure Portal du hub, avec le
   * compte et l'abonnement réellement actifs, pour qu'un processus enfant (la
   * vérification active Copilot) utilise la même session sans `az login`.
   */
  async cliAccess(): Promise<AzurePortalCliAccess> {
    if (this.attempt?.status === 'running') return { connected: false, reason: 'Connexion Azure Portal en cours dans Dragon Slayers Board.' };
    let settings: z.infer<typeof settingsSchema>;
    try { settings = await this.settings(); }
    catch (error) { return { connected: false, reason: error instanceof Error ? error.message : 'Configuration Azure Portal illisible.' }; }
    if (!settings.enabled) return { connected: false, reason: 'Azure Portal n’est pas connecté dans Dragon Slayers Board (onglet Connexions).' };
    try {
      const output = await this.run(['account', 'show', ...(settings.subscriptionId ? ['--subscription', settings.subscriptionId] : []), '--output', 'json']);
      const account = accountSchema.parse(JSON.parse(output) as unknown);
      return {
        connected: true, env: cliEnvironment(this.directory),
        account: account.user.name, subscriptionId: account.id, subscriptionName: account.name,
      };
    } catch (error) {
      return { connected: false, reason: error instanceof Error ? error.message : 'Session Azure CLI de Dragon Slayers Board invalide.' };
    }
  }

  async login(): Promise<AzurePortalStatus> {
    if (this.stopped || this.disconnecting) throw new Error('La connexion Azure Portal est indisponible.');
    if (this.attempt?.status === 'running') return this.status();
    if (this.changing) throw new Error('Une modification Azure Portal est déjà en cours.');
    const attempt: LoginAttempt = { status: 'running', controller: new AbortController(), done: Promise.resolve() };
    this.attempt = attempt;
    attempt.done = this.authenticate(attempt);
    return this.status();
  }

  private async authenticate(attempt: LoginAttempt): Promise<void> {
    try {
      await this.save(false, null);
      attempt.controller.signal.throwIfAborted();
      await this.run(['account', 'clear'], attempt.controller.signal);
      await this.run(['login', '--output', 'json'], attempt.controller.signal);
      attempt.controller.signal.throwIfAborted();
      const subscriptions = await this.subscriptions(attempt.controller.signal);
      if (!subscriptions.length) throw new Error('Aucun abonnement Azure actif accessible pour ce compte.');
      attempt.controller.signal.throwIfAborted();
      await this.save(true, null);
      attempt.controller.signal.throwIfAborted();
      attempt.status = 'completed';
    } catch (error) {
      if (attempt.controller.signal.aborted) {
        try { await this.save(false, null); }
        catch { attempt.error = 'Connexion annulée, mais impossible de désactiver la configuration Azure Portal.'; }
      }
      attempt.error ??= error instanceof AzurePortalStopError ? error.message
        : attempt.controller.signal.aborted ? 'Connexion Azure annulée.'
        : error instanceof Error ? error.message : 'La connexion Azure Portal a échoué.';
      attempt.status = 'failed';
    }
  }

  async cancel(): Promise<void> {
    if (this.attempt?.status === 'running') {
      this.attempt.controller.abort();
      await this.attempt.done;
    }
  }

  async select(subscriptionId: string): Promise<AzurePortalStatus> {
    if (!z.string().uuid().safeParse(subscriptionId).success) throw new Error('Abonnement Azure invalide.');
    if (this.stopped || this.disconnecting || this.changing || this.attempt?.status === 'running') {
      throw new Error('Une modification Azure Portal est déjà en cours.');
    }
    this.changing = true;
    try {
      if (!(await this.settings()).enabled || this.attempt?.status === 'failed') throw new Error('Connecte Azure Portal avant de choisir un abonnement.');
      const subscriptions = await this.subscriptions();
      if (!subscriptions.some(({ id }) => id === subscriptionId)) throw new Error('Cet abonnement Azure n’est pas accessible.');
      await this.verifySubscription(subscriptionId);
      await this.save(true, subscriptionId);
      return { connected: true, subscriptions, subscriptionId };
    } finally { this.changing = false; }
  }

  async disconnect(): Promise<AzurePortalStatus> {
    if (this.disconnecting || this.changing) throw new Error('Une modification Azure Portal est déjà en cours.');
    this.disconnecting = true;
    try {
      await this.cancel();
      await this.save(false, null);
      this.attempt = null;
      await this.run(['logout']);
      return await this.status();
    } finally { this.disconnecting = false; }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.lifetime.abort();
    await this.cancel();
  }
}
