import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AzurePortalConnection } from './azure-portal.js';

const cli = vi.hoisted(() => vi.fn<(command: string, args: string[], options: {
  env?: Record<string, string>; stdin: string;
}) => Promise<{ stdout: string }>>());
vi.mock('execa', () => ({ execa: cli }));
const id = '11111111-1111-4111-8111-111111111111';
const tenantId = '22222222-2222-4222-8222-222222222222';
const accounts = [{ id, tenantId, name: 'Abonnement fictif', state: 'Enabled', user: { name: 'demo@example.invalid' } }];
let directory: string;
let service: AzurePortalConnection;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nexus-azure-portal-test-'));
  service = new AzurePortalConnection(directory);
  cli.mockReset();
  cli.mockImplementation(async (_command, args) => ({
    stdout: args[0] === 'logout' ? '' : args[1] === 'get-access-token'
      ? String(Math.floor(Date.now() / 1000) + 3600) : JSON.stringify(accounts),
  }));
});
afterEach(async () => { await service.stop(); await rm(directory, { recursive: true, force: true }); });

async function connected() {
  await service.login();
  await vi.waitFor(async () => expect((await service.status()).connected).toBe(true));
}

describe('connexion Azure Portal isolée', () => {
  it('ne lance aucune commande ni authentification sans action explicite', async () => {
    expect(await service.status()).toEqual({ connected: false, subscriptionId: null, subscriptions: [] });
    expect(cli).not.toHaveBeenCalled();
  });

  it('isole toutes les commandes, persiste le choix et ne retourne aucun jeton', async () => {
    await connected();
    expect((await service.status()).subscriptionId).toBeNull();
    const status = await service.select(id);
    expect(status).toMatchObject({ connected: true, subscriptionId: id, subscriptions: [{ id, tenantId }] });
    expect(cli.mock.calls.every(([command, , options]) => command === 'az'
      && options.env?.AZURE_CONFIG_DIR === join(directory, 'cli')
      && options.env?.AZURE_CORE_ENABLE_BROKER_ON_WINDOWS === 'false'
      && options.env?.AZURE_CORE_LOGIN_EXPERIENCE_V2 === 'off')).toBe(true);
    expect(cli.mock.calls.find(([, args]) => args[1] === 'get-access-token')?.[1]).toEqual([
      'account', 'get-access-token', '--subscription', id, '--resource', 'https://management.azure.com/',
      '--query', 'expires_on', '--output', 'tsv',
    ]);
    expect(JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8'))).toEqual({ enabled: true, subscriptionId: id });
    expect(await new AzurePortalConnection(directory).status()).toMatchObject({ connected: true, subscriptionId: id });
    expect(JSON.stringify(status)).not.toContain('accessToken');
    expect(cli.mock.calls.some(([, args]) => ['rest', 'role', 'group', 'resource'].includes(args[0]!))).toBe(false);
  });

  it('partage le lancement, permet l’annulation et ne reste pas connecté après annulation', async () => {
    cli.mockImplementationOnce(async () => new Promise(() => {}));
    expect((await service.login()).loginFlow?.status).toBe('running');
    await service.login();
    await vi.waitFor(() => expect(cli).toHaveBeenCalledOnce());
    await expect(service.select(id)).rejects.toThrow('déjà en cours');
    await service.cancel();
    expect(await service.status()).toMatchObject({ connected: false, loginFlow: { status: 'failed', error: 'Connexion Azure annulée.' } });
  });

  it('annule aussi la récupération des abonnements après la connexion Microsoft', async () => {
    cli.mockImplementation(async (_command, args) => args[1] === 'list'
      ? new Promise(() => {}) : { stdout: '[]' });
    await service.login();
    await vi.waitFor(() => expect(cli).toHaveBeenCalledTimes(3));
    await service.cancel();
    expect(await service.status()).toMatchObject({
      connected: false, loginFlow: { status: 'failed', error: 'Connexion Azure annulée.' },
    });
  });

  it.runIf(process.platform === 'win32').each([false, true])('arrête les seuls descendants CLI du PID possédé et signale un échec d’arrêt : %s', async (fails) => {
    cli.mockReturnValueOnce(Object.assign(new Promise<{ stdout: string }>(() => {}), { pid: 43210 }));
    cli.mockImplementationOnce(async (command, args) => {
      expect(command).toBe('powershell.exe');
      expect(args.join(' ')).toContain('Stop-AzureCli 43210');
      expect(args.join(' ')).toContain('Stop-Process -Id $processId');
      if (fails) throw new Error('Détail interne de terminaison');
      return { stdout: '' };
    });
    await service.login();
    await vi.waitFor(() => expect(cli).toHaveBeenCalledOnce());
    await service.cancel();
    const status = await service.status();
    expect(status).toMatchObject({
      connected: false,
      loginFlow: { status: 'failed', error: fails ? expect.stringContaining('Impossible d’arrêter complètement') : 'Connexion Azure annulée.' },
    });
    expect(JSON.stringify(status)).not.toContain('Détail interne');
    expect(cli).toHaveBeenCalledTimes(2);
  });

  it('refuse un abonnement non connu et garde le profil global inchangé lors de la déconnexion', async () => {
    await connected();
    cli.mockClear();
    await expect(service.select('--query accessToken')).rejects.toThrow('invalide');
    expect(cli).not.toHaveBeenCalled();
    await expect(service.select('33333333-3333-4333-8333-333333333333')).rejects.toThrow('pas accessible');
    expect(await service.disconnect()).toMatchObject({ connected: false });
    expect(cli.mock.calls.at(-1)?.[1]).toEqual(['logout']);
    expect(cli.mock.calls.at(-1)?.[2].env?.AZURE_CONFIG_DIR).toBe(join(directory, 'cli'));
    expect(await new AzurePortalConnection(directory).status()).toMatchObject({ connected: false });
  });

  it('remonte une erreur Microsoft sans divulguer la sortie CLI ou des identifiants', async () => {
    cli.mockRejectedValueOnce({ stderr: 'secret-interne AADSTS53003 autre-secret' });
    await service.login();
    await vi.waitFor(async () => expect((await service.status()).loginFlow?.status).toBe('failed'));
    const status = await service.status();
    expect(status).toMatchObject({ connected: false, loginFlow: { error: expect.stringContaining('AADSTS53003') } });
    expect(JSON.stringify(status)).not.toContain('secret');
  });

  it('signale une session expirée sans accepter un abonnement par défaut', async () => {
    await connected();
    cli.mockImplementation(async (_command, args) => ({ stdout: args[1] === 'get-access-token' ? '1' : JSON.stringify(accounts) }));
    await expect(service.select(id)).rejects.toThrow('plus valide');
    expect(JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8')).subscriptionId).toBeNull();
  });
});
