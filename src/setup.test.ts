import { describe, expect, it } from 'vitest';
import { getSetupStatus, isSupportedNodeVersion } from './setup.js';

describe('diagnostic de première installation', () => {
  it('respecte les plages Node.js prises en charge par le paquet', () => {
    expect(isSupportedNodeVersion('20.18.9')).toBe(false);
    expect(isSupportedNodeVersion('20.19.0')).toBe(true);
    expect(isSupportedNodeVersion('21.0.0')).toBe(false);
    expect(isSupportedNodeVersion('22.11.9')).toBe(false);
    expect(isSupportedNodeVersion('22.12.0')).toBe(true);
    expect(isSupportedNodeVersion('24.0.0')).toBe(true);
  });

  it('signale les outils manquants sans exposer la sortie complète des commandes', async () => {
    const status = await getSetupStatus(async (command) => {
      if (command === 'git') return { stdout: 'git version 2.45.0\nsensitive trailing output' };
      const error = Object.assign(new Error('not found'), { code: 'ENOENT' });
      throw error;
    });

    expect(status.checks).toMatchObject([
      { id: 'node', ready: true },
      { id: 'git', ready: true, detail: 'git version 2.45.0' },
      { id: 'azure-cli', ready: false, detail: 'Non installé ou absent du PATH.' },
      { id: 'copilot', ready: false, detail: 'Non installé ou absent du PATH.' },
    ]);
    expect(JSON.stringify(status)).not.toContain('sensitive trailing output');
  });

  it('laisse plus de 5 s à Azure CLI, qui cherche ses mises à jour au démarrage', async () => {
    const timeouts: Record<string, number | undefined> = {};
    await getSetupStatus(async (command, _args, timeout) => { timeouts[command] = timeout; return { stdout: 'ok' }; });
    expect(timeouts.az).toBeGreaterThanOrEqual(20_000);
    expect(timeouts.git).toBeUndefined();
  });
});
