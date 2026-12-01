import { get, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActionsFile } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import { createServer } from './create-server.js';
import { PtySessionManager } from './pty-session-manager.js';

const connection = {
  method: vi.fn(async () => 'pat' as const),
  connectCli: vi.fn(async () => undefined),
  connectPat: vi.fn(async (_token: string) => undefined),
  disconnect: vi.fn(async () => undefined),
};
let server: Server;
let base: string;

beforeAll(async () => {
  const actionsFile: ActionsFile = { stacks: {}, actions: [] };
  const context: RepoContext = { inGitRepo: false, cwd: process.cwd() };
  server = createServer({ actionsFile, getRepoContext: () => context, sessions: new PtySessionManager(), azureConnection: connection });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Serveur indisponible');
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(() => server.close());

describe('connexions locales', () => {
  it('ne renvoie que la méthode et interdit les hôtes non locaux', async () => {
    const status = await fetch(`${base}/api/connections/azure-devops`);
    expect(await status.json()).toEqual({ method: 'pat' });
    expect(status.headers.get('cache-control')).toBe('no-store');
    const statusCode = await new Promise<number | undefined>((resolve, reject) => {
      get(`${base}/api/connections/azure-devops`, { headers: { Host: 'attacker.example' } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    expect(statusCode).toBe(403);
  });

  it('refuse les requêtes de modification sans origine locale et accepte un PAT local', async () => {
    const request = (origin: string) => fetch(`${base}/api/connections/azure-devops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ method: 'pat', token: 'test-secret' }),
    });
    expect((await request('https://attacker.example')).status).toBe(403);
    expect(connection.connectPat).not.toHaveBeenCalled();
    const result = await request(base);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ method: 'pat' });
    expect(connection.connectPat).toHaveBeenCalledWith('test-secret');
  });
});
