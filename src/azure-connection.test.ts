import { describe, expect, it, vi } from 'vitest';
import { AzureConnection, validateAzureAuthorization } from './azure-connection.js';

const { runCli } = vi.hoisted(() => ({ runCli: vi.fn() }));
vi.mock('execa', () => ({ execa: runCli }));

function setup() {
  let value: string | null = null;
  const store = {
    getPassword: vi.fn(async () => value),
    setPassword: vi.fn(async (next: string) => { value = next; }),
  };
  const validate = vi.fn(async (_authorization: string) => undefined);
  const cli = vi.fn(async () => 'Bearer cli-token');
  return { connection: new AzureConnection(() => store, cli, validate), store, validate, cli };
}

describe('Azure DevOps connections', () => {
  it.each(['cli', 'pat'] as const)('ne confirme la connexion %s qu’après validation Azure et ne renvoie aucun jeton', async (method) => {
    const { connection, validate } = setup();
    if (method === 'pat') await connection.connectPat('test-pat');
    validate.mockClear();
    expect(await connection.status()).toEqual({ method, connected: true });
    expect(validate).toHaveBeenCalledOnce();
    validate.mockRejectedValueOnce(new Error('Connexion expirée'));
    await expect(connection.status()).rejects.toThrow('Connexion expirée');
  });

  it('ne vérifie pas Azure après une déconnexion explicite', async () => {
    const { connection, validate, cli } = setup();
    await connection.disconnect();
    expect(await connection.status()).toEqual({ method: 'none', connected: false });
    expect(validate).not.toHaveBeenCalled();
    expect(cli).not.toHaveBeenCalled();
  });

  it('lit le jeton et son expiration UTC fournis par Azure CLI sans relancer la commande pour chaque requête', async () => {
    runCli.mockResolvedValueOnce({ stdout: JSON.stringify({ accessToken: 'test-cli-token', expires_on: Math.floor(Date.now() / 1000) + 3600 }) });
    const connection = new AzureConnection(() => ({
      getPassword: async () => null, setPassword: async () => {},
    }));
    expect(await connection.authorization()).toBe('Bearer test-cli-token');
    expect(await connection.authorization()).toBe('Bearer test-cli-token');
    expect(runCli).toHaveBeenCalledTimes(1);
    expect(runCli).toHaveBeenCalledWith('az', expect.arrayContaining(['--output', 'json']), { timeout: 30000 });
    runCli.mockClear();
  });

  it('partage la commande CLI simultanée et renouvelle le cache après cinq minutes ou avant expiration', async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      let release!: (value: { authorization: string; expiresAt: number }) => void;
      const pending = new Promise<{ authorization: string; expiresAt: number }>((resolve) => { release = resolve; });
      const cli = vi.fn(async () => ({ authorization: 'Bearer refreshed', expiresAt: now + 90_000 }))
        .mockImplementationOnce(() => pending);
      const connection = new AzureConnection(() => ({
        getPassword: async () => null, setPassword: async () => {},
      }), cli);
      const first = connection.authorization();
      const concurrent = connection.authorization();
      await vi.waitFor(() => expect(cli).toHaveBeenCalledTimes(1));
      release({ authorization: 'Bearer initial', expiresAt: now + 3600_000 });
      expect(await Promise.all([first, concurrent])).toEqual(['Bearer initial', 'Bearer initial']);
      expect(await connection.authorization()).toBe('Bearer initial');
      expect(cli).toHaveBeenCalledTimes(1);
      now += 5 * 60_000;
      expect(await connection.authorization()).toBe('Bearer refreshed');
      expect(cli).toHaveBeenCalledTimes(2);
      now += 30_000;
      expect(await connection.authorization()).toBe('Bearer refreshed');
      expect(cli).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });

  it('ne cache ni une erreur ni un jeton sans expiration et ne restaure pas un cache invalidé pendant son chargement', async () => {
    let saved: string | null = null;
    let release!: (value: { authorization: string; expiresAt: number }) => void;
    const pending = new Promise<{ authorization: string; expiresAt: number }>((resolve) => { release = resolve; });
    const cli = vi.fn<() => Promise<string | { authorization: string; expiresAt: number }>>()
      .mockRejectedValueOnce(new Error('CLI indisponible'))
      .mockImplementationOnce(() => pending)
      .mockResolvedValue('Bearer current');
    const connection = new AzureConnection(() => ({
      getPassword: async () => saved, setPassword: async (value) => { saved = value; },
    }), cli, async () => {});
    await expect(connection.authorization()).rejects.toThrow('CLI indisponible');
    const old = connection.authorization();
    await vi.waitFor(() => expect(cli).toHaveBeenCalledTimes(2));
    await connection.disconnect();
    release({ authorization: 'Bearer old', expiresAt: Date.now() + 3600_000 });
    await old;
    await expect(connection.authorization()).rejects.toThrow('Connecte Azure DevOps');
    await connection.connectCli();
    expect(await connection.authorization()).toBe('Bearer current');
    expect(cli).toHaveBeenCalledTimes(4);
    await connection.authorization();
    expect(cli).toHaveBeenCalledTimes(5);
  });

  it('conserve la compatibilité CLI et persiste un PAT validé sans le renvoyer comme méthode', async () => {
    const { connection, validate } = setup();
    expect(await connection.method()).toBe('cli');
    expect(await connection.authorization()).toBe('Bearer cli-token');
    await connection.connectPat(' test-pat ');
    expect(validate).toHaveBeenCalledWith(`Basic ${Buffer.from(':test-pat').toString('base64')}`);
    expect(await connection.method()).toBe('pat');
    expect(await connection.authorization()).toBe(`Basic ${Buffer.from(':test-pat').toString('base64')}`);
  });

  it('ne remplace pas une connexion si la validation échoue', async () => {
    const { connection, store, validate } = setup();
    validate.mockRejectedValueOnce(new Error('refusé'));
    await expect(connection.connectPat('invalid')).rejects.toThrow('refusé');
    expect(store.setPassword).not.toHaveBeenCalled();
    expect(await connection.method()).toBe('cli');
    await expect(connection.connectPat('  ')).rejects.toThrow('invalide');
  });

  it('supprime le PAT lors de la déconnexion ou du passage à CLI', async () => {
    const { connection, store } = setup();
    await connection.connectPat('test-pat');
    await connection.disconnect();
    expect(await connection.method()).toBe('none');
    expect(await store.getPassword()).not.toContain('test-pat');
    await expect(connection.authorization()).rejects.toThrow('Connecte Azure DevOps');
    await connection.connectPat('another-pat');
    await connection.connectCli();
    expect(await store.getPassword()).not.toContain('another-pat');
    expect(await connection.authorization()).toBe('Bearer cli-token');
  });

  it('signale un coffre inaccessible plutôt que de changer silencieusement de méthode', async () => {
    const connection = new AzureConnection(() => ({
      getPassword: async () => { throw new Error('locked'); },
      setPassword: async () => { throw new Error('locked'); },
    }));
    await expect(connection.method()).rejects.toThrow('coffre sécurisé');
    await expect(connection.disconnect()).rejects.toThrow('coffre sécurisé');
  });

  it('refuse une page de connexion HTML renvoyée avec un code de succès', async () => {
    const request: typeof fetch = async () => new Response('<html>login</html>', {
      status: 203,
      headers: { 'Content-Type': 'text/html' },
    });
    await expect(validateAzureAuthorization('Basic test', request)).rejects.toThrow('réponse inattendue');
  });
});
