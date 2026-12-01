import { describe, expect, it, vi } from 'vitest';
import { AzureConnection, validateAzureAuthorization } from './azure-connection.js';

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
