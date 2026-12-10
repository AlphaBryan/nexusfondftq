import { describe, expect, it, vi } from 'vitest';
import { readActiveFunctionDeployment } from './azure-function-deployment.js';

const azure = {
  connected: true as const, env: { AZURE_CONFIG_DIR: 'profil-hub' }, account: 'compte',
  subscriptionId: 'abonnement', subscriptionName: 'DEV',
};
const signal = new AbortController().signal;
const runner = () => vi.fn<(args: string[], env: Record<string, string>, signal: AbortSignal) => Promise<string>>();
const app = JSON.stringify({ name: 'fonction', state: 'Running' });
const page = (records: object[], nextLink: string | null = null) => JSON.stringify({ records, nextLink });

describe('lecture du déploiement actif Azure Function', () => {
  it('renvoie uniquement les métadonnées sûres de l’entrée active', async () => {
    const run = runner().mockResolvedValueOnce(app).mockResolvedValueOnce(page([{
      active: true, status: 4, endTime: '2026-12-08T20:50:34Z',
      message: JSON.stringify({ buildNumber: '1.122.1', commitId: '7508795', branch: 'Fix-guid', secret: 'ne-pas-renvoyer' }),
    }]));
    const result = await readActiveFunctionDeployment({ group: 'groupe', app: 'fonction' }, azure, signal, run);
    expect(result).toMatchObject({
      app: { name: 'fonction', state: 'Running' }, slot: 'production',
      activeDeployment: { status: 4, endTime: '2026-12-08T20:50:34Z',
        metadata: { buildNumber: '1.122.1', commitId: '7508795', branch: 'Fix-guid' } },
      limitation: expect.stringContaining('ne prouvent pas'),
    });
    expect(JSON.stringify(result)).not.toContain('ne-pas-renvoyer');
    expect(run.mock.calls[0]![0]).toContain('--subscription');
    expect(run.mock.calls[0]![0]).toContain('abonnement');
    expect(run.mock.calls[0]![1]).toEqual(azure.env);
    expect(run.mock.calls[1]![0]).toContain('https://management.azure.com/subscriptions/abonnement/resourceGroups/groupe/providers/Microsoft.Web/sites/fonction/deployments?api-version=2024-04-01');
  });

  it('suit les pages et refuse de choisir entre plusieurs entrées actives', async () => {
    const next = 'https://management.azure.com/subscriptions/abonnement/resourceGroups/groupe/providers/Microsoft.Web/sites/fonction/slots/staging/deployments?next=2';
    const entry = { active: true, status: 4, endTime: null, message: null };
    const run = runner().mockResolvedValueOnce(app).mockResolvedValueOnce(page([entry], next)).mockResolvedValueOnce(page([entry]));
    expect(await readActiveFunctionDeployment({ group: 'groupe', app: 'fonction', slot: 'staging' }, azure, signal, run))
      .toMatchObject({ slot: 'staging', activeDeployment: null, limitation: expect.stringContaining('2 déploiement') });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('ne transmet jamais la réponse brute quand le message est illisible', async () => {
    const run = runner().mockResolvedValueOnce(app).mockResolvedValueOnce(page([{
      active: true, status: 4, endTime: null, message: 'secret non JSON',
    }]));
    const result = await readActiveFunctionDeployment({ group: 'groupe', app: 'fonction' }, azure, signal, run);
    expect(result).toMatchObject({ activeDeployment: { status: 4 }, limitation: expect.stringContaining('illisibles') });
    expect(JSON.stringify(result)).not.toContain('secret non JSON');
  });

  it('refuse les cibles et liens de pagination arbitraires', async () => {
    const run = runner().mockResolvedValueOnce(app).mockResolvedValueOnce(page([], 'https://exemple.invalid/vol'));
    await expect(readActiveFunctionDeployment({ group: '../autre', app: 'fonction' }, azure, signal, run)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    await expect(readActiveFunctionDeployment({ group: 'groupe', app: 'fonction' }, azure, signal, run)).rejects.toThrow('pagination invalide');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('signale une connexion absente ou une annulation sans accéder à Azure', async () => {
    const run = runner();
    await expect(readActiveFunctionDeployment({ group: 'groupe', app: 'fonction' },
      { connected: false, reason: 'Non connecté' }, signal, run)).rejects.toThrow('Non connecté');
    const controller = new AbortController(); controller.abort(new Error('Annulée'));
    await expect(readActiveFunctionDeployment({ group: 'groupe', app: 'fonction' }, azure, controller.signal, run)).rejects.toThrow('Annulée');
    expect(run).not.toHaveBeenCalled();
  });
});
