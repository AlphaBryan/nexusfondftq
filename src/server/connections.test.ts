import { get, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActionsFile } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import { createServer } from './create-server.js';
import { PtySessionManager } from './pty-session-manager.js';
import { CalendarStore } from '../calendar.js';

const connection = {
  method: vi.fn(async () => 'pat' as const),
  status: vi.fn(async () => ({ method: 'pat' as const, connected: true })),
  connectCli: vi.fn(async () => undefined),
  connectBrowser: vi.fn(async (closePrevious: () => Promise<void>) => { await closePrevious(); }),
  connectPat: vi.fn(async (_token: string) => undefined),
  disconnect: vi.fn(async () => undefined),
};
const portal = {
  status: vi.fn(async () => ({ connected: false, subscriptionId: null, subscriptions: [] })),
  login: vi.fn(async () => ({ connected: false, subscriptionId: null, subscriptions: [], loginFlow: { status: 'running' as const } })),
  cancel: vi.fn(async () => undefined),
  select: vi.fn(async (_id: string) => ({ connected: true, subscriptionId: _id, subscriptions: [] })),
  disconnect: vi.fn(async () => ({ connected: false, subscriptionId: null, subscriptions: [] })),
  cliAccess: vi.fn(async () => ({ connected: false as const, reason: 'Non connecté.' })),
};
let server: Server;
let base: string;
let calendarDir: string;

beforeAll(async () => {
  const actionsFile: ActionsFile = { stacks: {}, actions: [] };
  const context: RepoContext = { inGitRepo: false, cwd: process.cwd() };
  calendarDir = await mkdtemp(join(tmpdir(), 'nexus-calendar-api-'));
  const calendar = new CalendarStore(join(calendarDir, 'calendar.json'), () => new Date(2026, 11, 30, 12));
  server = createServer({ actionsFile, getRepoContext: () => context, sessions: new PtySessionManager(), azureConnection: connection, azurePortal: portal, calendar });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Serveur indisponible');
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(calendarDir, { recursive: true, force: true });
});

function statusWithHost(host: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    get(`${base}/api/connections/azure-devops`, { headers: { Host: host } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
}

describe('connexions locales', () => {
  it('protège les actions Azure Portal et conserve la connexion Azure DevOps indépendante', async () => {
    const before = await (await fetch(`${base}/api/state`)).json() as { azureConnectionRevision: string };
    const status = await fetch(`${base}/api/connections/azure-portal`);
    expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await status.json()).toMatchObject({ connected: false });
    for (const action of ['login', 'cancel', 'subscription', 'disconnect']) {
      const request = (origin: string, json = true) => fetch(`${base}/api/connections/azure-portal/${action}`, {
        method: 'POST', headers: { Origin: origin, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: JSON.stringify({ subscriptionId: '11111111-1111-4111-8111-111111111111' }),
      });
      expect((await request('https://attacker.example')).status).toBe(403);
      expect((await request(base, false)).status).toBe(403);
      expect((await request(base)).status).toBe(200);
    }
    expect(portal.login).toHaveBeenCalledOnce();
    expect(portal.cancel).toHaveBeenCalledOnce();
    expect(portal.select).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
    const after = await (await fetch(`${base}/api/state`)).json() as { azureConnectionRevision: string };
    expect(after.azureConnectionRevision).toBe(before.azureConnectionRevision);
  });

  it('renvoie la méthode et son état vérifié sans identifiants et interdit les hôtes non locaux', async () => {
    const status = await fetch(`${base}/api/connections/azure-devops`);
    expect(await status.json()).toEqual({ method: 'pat', connected: true });
    expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await statusWithHost('attacker.example')).toBe(403);
  });

  it('ne transforme pas un échec de vérification Azure DevOps en connexion réussie', async () => {
    connection.status.mockRejectedValueOnce(new Error('Connexion Azure DevOps refusée.'));
    const status = await fetch(`${base}/api/connections/azure-devops`);
    expect(status.status).toBe(502);
    expect(await status.json()).toEqual({ error: 'Connexion Azure DevOps refusée.' });
  });

  it('lance la connexion Microsoft depuis le hub et renvoie la méthode vérifiée', async () => {
    const result = await fetch(`${base}/api/connections/azure-devops`, {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'browser' }),
    });
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ method: 'cli', connected: true });
    expect(connection.connectBrowser).toHaveBeenCalledOnce();
  });

  describe('API calendrier locale', () => {
    it('protège les écritures et permet création, modification et suppression', async () => {
      const body = JSON.stringify({ date: '2026-12-30', title: 'Travail' });
      const request = (path: string, method: string, origin: string, json = body) => fetch(`${base}${path}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: origin }, body: json,
      });
      expect((await request('/api/calendar', 'POST', 'https://attacker.example')).status).toBe(403);
      expect((await request('/api/calendar/sync', 'POST', 'https://attacker.example', JSON.stringify({ date: '2026-12-30', items: [] }))).status).toBe(403);
      expect((await fetch(`${base}/api/calendar`, { method: 'POST', headers: { Origin: base }, body })).status).toBe(403);
      const created = await request('/api/calendar', 'POST', base);
      expect(created.status).toBe(201);
      const entry = await created.json() as { id: string };
      expect((await request(`/api/calendar/${entry.id}`, 'PUT', base, JSON.stringify({
        date: '2026-12-29', title: 'Autre', hours: 1.5,
      }))).status).toBe(200);
      const listed = await fetch(`${base}/api/calendar`);
      expect(listed.headers.get('cache-control')).toBe('no-store');
      expect((await listed.json() as { entries: Array<{ title: string; hours: number }> }).entries)
        .toMatchObject([{ title: 'Autre', hours: 1.5 }]);
      expect((await request(`/api/calendar/${entry.id}`, 'DELETE', 'https://attacker.example', '{}')).status).toBe(403);
      expect((await request(`/api/calendar/${entry.id}`, 'DELETE', base, '{}')).status).toBe(200);
      expect((await request(`/api/calendar/${entry.id}`, 'DELETE', base, '{}')).status).toBe(404);
    });
  });

  it('refuse les requêtes de modification sans origine locale et accepte un PAT local', async () => {
    const before = await (await fetch(`${base}/api/state`)).json() as { azureConnectionRevision: string; instanceId: string };
    const request = (origin: string) => fetch(`${base}/api/connections/azure-devops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ method: 'pat', token: 'test-secret' }),
    });
    expect((await request('https://attacker.example')).status).toBe(403);
    expect(connection.connectPat).not.toHaveBeenCalled();
    const result = await request(base);
    expect(result.status).toBe(200);
    const body = await result.json() as { method: string; azureConnectionRevision: string };
    expect(body.method).toBe('pat');
    expect(body.azureConnectionRevision).not.toBe(before.azureConnectionRevision);
    const after = await (await fetch(`${base}/api/state`)).json() as { azureConnectionRevision: string; instanceId: string };
    expect(after.azureConnectionRevision).toBe(body.azureConnectionRevision);
    expect(after.instanceId).toBe(before.instanceId);
    expect(connection.connectPat).toHaveBeenCalledWith('test-secret');
  });

  it('accepte localhost pour la page et les API sans accepter une autre origine locale', async () => {
    const origin = base.replace('127.0.0.1', 'localhost');
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const request = (path: string, body: object, requestOrigin = origin) => fetch(`${origin}${path}`, {
      method: 'POST', headers: { ...headers, Origin: requestOrigin }, body: JSON.stringify(body),
    });
    expect((await fetch(`${origin}/`)).status).toBe(200);
    expect((await request('/api/calendar', { date: '2026-12-30', title: 'Adresse locale' }, base)).status).toBe(403);
    expect((await request('/api/calendar', { date: '2026-12-30', title: 'Adresse locale' }, 'https://attacker.example')).status).toBe(403);
    const created = await request('/api/calendar', { date: '2026-12-30', title: 'Adresse locale' });
    expect(created.status).toBe(201);
    const entry = await created.json() as { id: string };
    expect((await fetch(`${origin}/api/calendar/${entry.id}`, { method: 'DELETE', headers, body: '{}' })).status).toBe(200);
    expect((await request('/api/connections/azure-devops', { method: 'pat', token: 'test-secret' })).status).toBe(200);
    expect((await request('/api/azure-devops/repositories', {})).status).toBe(409);
    expect((await request('/api/copilot/workitems/0', {})).status).toBe(400);
  });

  it.each(['localhost.attacker.example', 'attacker.localhost'])('refuse le faux hôte local %s', async (host) => {
    expect(await statusWithHost(`${host}:${new URL(base).port}`)).toBe(403);
  });
});
