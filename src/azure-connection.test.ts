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

  it('connecte le profil isolé au tenant de l’organisation et le réutilise après redémarrage', async () => {
    let saved: string | null = null;
    const store = () => ({
      getPassword: async () => saved,
      setPassword: async (value: string) => { saved = value; },
    });
    const tenant = '22222222-2222-4222-8222-222222222222';
    const login = vi.fn(async (_tenant: string) => {});
    const cli = vi.fn(async (_tenant?: string) => 'Bearer cli-token');
    const validate = vi.fn(async (_authorization: string) => {});
    const connection = new AzureConnection(store, cli, validate, async () => tenant, login);
    await connection.connectBrowser();
    expect(login).toHaveBeenCalledWith(tenant, expect.any(AbortSignal));
    expect(validate).toHaveBeenCalledWith('Bearer cli-token');
    expect(JSON.parse(saved!)).toEqual({ method: 'cli', tenantId: tenant });
    const restored = new AzureConnection(store, cli, validate);
    expect(await restored.authorization()).toBe('Bearer cli-token');
    expect(cli).toHaveBeenLastCalledWith(tenant);
  });

  it('ouvre la connexion pendant la fermeture des parcours, sans changer de compte avant leur fermeture', async () => {
    let saved = JSON.stringify({ method: 'pat', token: 'ancien-pat' });
    let finishClosing!: () => void;
    const closing = new Promise<void>((resolve) => { finishClosing = resolve; });
    const login = vi.fn(async (_tenant: string, _signal?: AbortSignal) => {});
    const validate = vi.fn(async (_authorization: string) => {});
    const connection = new AzureConnection(() => ({
      getPassword: async () => saved, setPassword: async (value: string) => { saved = value; },
    }), async () => 'Bearer cli-token', validate, async () => '22222222-2222-4222-8222-222222222222', login);
    const attempt = connection.connectBrowser(() => closing);
    await vi.waitFor(() => expect(validate).toHaveBeenCalledOnce());
    expect(login).toHaveBeenCalledOnce();
    expect(JSON.parse(saved).method).toBe('pat');
    finishClosing();
    await attempt;
    expect(JSON.parse(saved).method).toBe('cli');
  });

  it('annule la connexion en cours si la fermeture des parcours échoue', async () => {
    let saved = JSON.stringify({ method: 'pat', token: 'ancien-pat' });
    let failClosing!: (error: Error) => void;
    const closing = new Promise<void>((_resolve, reject) => { failClosing = reject; });
    const login = vi.fn((_tenant: string, signal?: AbortSignal) => new Promise<void>((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new Error('Connexion annulée.')), { once: true });
    }));
    const connection = new AzureConnection(() => ({
      getPassword: async () => saved, setPassword: async (value: string) => { saved = value; },
    }), async () => 'Bearer cli-token', async () => {}, async () => '22222222-2222-4222-8222-222222222222', login);
    const attempt = connection.connectBrowser(() => closing);
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    failClosing(new Error('Fermeture impossible'));
    await expect(attempt).rejects.toThrow('Fermeture impossible');
    expect(JSON.parse(saved).method).toBe('pat');
  });

  it('ne remplace pas la connexion enregistrée si la connexion Microsoft échoue', async () => {
    const { store, validate, cli } = setup();
    await store.setPassword(JSON.stringify({ method: 'pat', token: 'ancien-pat' }));
    const connection = new AzureConnection(() => store, cli, validate, async () => '22222222-2222-4222-8222-222222222222',
      async () => { throw new Error('Connexion refusée'); });
    await expect(connection.connectBrowser()).rejects.toThrow('Connexion refusée');
    expect(await connection.method()).toBe('pat');
    expect(await connection.authorization()).toBe(`Basic ${Buffer.from(':ancien-pat').toString('base64')}`);
  });

  it('ne confirme pas la connexion Microsoft si Azure DevOps refuse le compte', async () => {
    const { store, cli } = setup();
    await store.setPassword(JSON.stringify({ method: 'pat', token: 'ancien-pat' }));
    const connection = new AzureConnection(() => store, cli, async () => { throw new Error('HTTP 401'); },
      async () => '22222222-2222-4222-8222-222222222222', async () => {});
    await expect(connection.connectBrowser()).rejects.toThrow('HTTP 401');
    expect(await connection.method()).toBe('pat');
  });

  it('demande le jeton du bon tenant dans le profil CLI du hub', async () => {
    runCli.mockResolvedValueOnce({ stdout: JSON.stringify({ accessToken: 'test-cli-token' }) });
    const tenant = '22222222-2222-4222-8222-222222222222';
    const connection = new AzureConnection(() => ({
      getPassword: async () => JSON.stringify({ method: 'cli', tenantId: tenant }), setPassword: async () => {},
    }));
    expect(await connection.authorization()).toBe('Bearer test-cli-token');
    expect(runCli).toHaveBeenCalledWith('az', expect.arrayContaining(['--tenant', tenant]), expect.objectContaining({
      env: expect.objectContaining({ AZURE_CONFIG_DIR: expect.stringMatching(/azure-devops[\\/]cli$/) }),
    }));
    runCli.mockClear();
  });

  it('détecte le tenant et lance Azure CLI dans un profil dédié sans renvoyer le jeton', async () => {
    const tenant = '22222222-2222-4222-8222-222222222222';
    const request = vi.fn(async () => new Response(null, {
      status: 401, headers: { 'WWW-Authenticate': `Bearer authorization_uri=https://login.microsoftonline.com/${tenant}` },
    }));
    vi.stubGlobal('fetch', request);
    runCli.mockReset();
    runCli.mockResolvedValueOnce({ stdout: '[]' });
    runCli.mockResolvedValueOnce({ stdout: JSON.stringify({ accessToken: 'jeton-fictif' }) });
    let saved: string | null = null;
    try {
      const validate = vi.fn(async (_authorization: string) => {});
      const connection = new AzureConnection(() => ({
        getPassword: async () => saved,
        setPassword: async (value: string) => { saved = value; },
      }), undefined, validate);
      await connection.connectBrowser();
      expect(request).toHaveBeenCalledWith(expect.stringContaining('/_apis/connectionData'), expect.objectContaining({
        headers: expect.objectContaining({ 'X-TFS-FedAuthRedirect': 'Suppress' }),
      }));
      expect(runCli).toHaveBeenCalledWith('az', ['login', '--tenant', tenant, '--allow-no-subscriptions', '--output', 'json'],
        expect.objectContaining({ env: expect.objectContaining({ AZURE_CONFIG_DIR: expect.stringMatching(/azure-devops[\\/]cli$/) }), stdin: 'ignore' }));
      expect(validate).toHaveBeenCalledWith('Bearer jeton-fictif');
      expect(saved).not.toContain('jeton-fictif');
    } finally {
      vi.unstubAllGlobals();
      runCli.mockReset();
    }
  });

  it('déconnecte uniquement le profil CLI dédié lorsque la connexion Microsoft est active', async () => {
    runCli.mockResolvedValueOnce({ stdout: '' });
    let saved = JSON.stringify({ method: 'cli', tenantId: '22222222-2222-4222-8222-222222222222' });
    const connection = new AzureConnection(() => ({
      getPassword: async () => saved,
      setPassword: async (value: string) => { saved = value; },
    }));
    await connection.disconnect();
    expect(runCli).toHaveBeenCalledWith('az', ['logout'], expect.objectContaining({
      env: expect.objectContaining({ AZURE_CONFIG_DIR: expect.stringMatching(/azure-devops[\\/]cli$/) }),
    }));
    expect(JSON.parse(saved)).toEqual({ method: 'none' });
    runCli.mockClear();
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

  it('indique comment reconnecter Azure CLI au tenant demandé par Azure DevOps après un 401', async () => {
    const request: typeof fetch = async () => new Response(null, {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer authorization_uri=https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555, Basic realm="https://dev.azure.com/"' },
    });
    await expect(validateAzureAuthorization('Bearer token-secret', request)).rejects.toThrow(
      'az login --tenant 11111111-2222-3333-4444-555555555555 --allow-no-subscriptions',
    );
    await expect(validateAzureAuthorization('Basic pat-secret', request)).rejects.toThrow('Connexion Azure DevOps refusée (HTTP 401).');
  });

  it('ne reprend pas une autorité non Microsoft dans la commande de reconnexion', async () => {
    const request: typeof fetch = async () => new Response(null, {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer authorization_uri="https://attacker.example/11111111-2222-3333-4444-555555555555"' },
    });
    await expect(validateAzureAuthorization('Bearer token-secret', request)).rejects.toThrow('az login --allow-no-subscriptions');
    await expect(validateAzureAuthorization('Bearer token-secret', request)).rejects.not.toThrow('--tenant');
  });
});
