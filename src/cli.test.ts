import { createServer as createHttpServer, type Server } from 'node:http';
import open from 'open';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from './cli.js';
import { createServer } from './server/create-server.js';

vi.mock('open', () => ({ default: vi.fn(async () => {}) }));
vi.mock('./actions/load.js', () => ({ loadActionsFile: vi.fn(() => ({ stacks: {}, actions: [] })) }));
vi.mock('./context/index.js', () => ({ buildRepoContext: vi.fn(async () => ({ inGitRepo: false, cwd: process.cwd() })) }));
vi.mock('./server/create-server.js', () => ({ createServer: vi.fn() }));

let servers: Server[];
let existingSignals = new Set([...process.listeners('SIGINT'), ...process.listeners('SIGTERM')]);

beforeEach(() => {
  servers = [];
  existingSignals = new Set([...process.listeners('SIGINT'), ...process.listeners('SIGTERM')]);
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.mocked(createServer).mockImplementation(() => {
    const server = createHttpServer();
    vi.spyOn(server, 'listen').mockReturnValue(server);
    servers.push(server);
    return server;
  });
});

afterEach(() => {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    for (const listener of process.listeners(signal)) {
      if (!existingSignals.has(listener)) process.removeListener(signal, listener);
    }
  }
  vi.restoreAllMocks();
});

async function launch(args: string[]) {
  const index = servers.length;
  const started = main(args);
  await vi.waitFor(() => expect(servers).toHaveLength(index + 1));
  const server = servers[index]!;
  server.emit('listening');
  await started;
  return server;
}

describe('adresse locale du hub', () => {
  it('réutilise le même port à chaque démarrage sans ouvrir le navigateur si demandé', async () => {
    const first = await launch(['--no-open']);
    const second = await launch(['--no-open']);
    expect(first.listen).toHaveBeenCalledWith(6144, '127.0.0.1');
    expect(second.listen).toHaveBeenCalledWith(6144, '127.0.0.1');
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Dragon Slayers Board est demarre'));
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('http://localhost:6144/'));
    expect(open).not.toHaveBeenCalled();
  });

  it('permet un port explicite et ouvre son adresse localhost', async () => {
    const server = await launch(['--port', '6145']);
    expect(server.listen).toHaveBeenCalledWith(6145, '127.0.0.1');
    expect(open).toHaveBeenCalledWith('http://localhost:6145/');
  });

  it.each([undefined, '0', '65536', 'abc', '6144.5'])('refuse le port invalide %s avant de créer le serveur', async (value) => {
    await expect(main(value === undefined ? ['--port'] : ['--port', value])).rejects.toThrow('--port attend un entier entre 1 et 65535.');
    expect(createServer).not.toHaveBeenCalled();
  });

  it('signale un port occupé sans basculer silencieusement vers une autre adresse', async () => {
    const started = main(['--no-open']);
    const rejected = expect(started).rejects.toThrow('Le port 6144 est déjà utilisé.');
    await vi.waitFor(() => expect(servers).toHaveLength(1));
    const server = servers[0]!;
    server.emit('error', Object.assign(new Error('Port occupé'), { code: 'EADDRINUSE' }));
    await rejected;
    expect(server.listen).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });
});
