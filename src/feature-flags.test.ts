import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FeatureFlags } from './feature-flags.js';

let directory: string | undefined;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });

describe('FeatureFlags', () => {
  it('active la détection sans activer les investigations, persiste les choix et ignore les fonctionnalités inconnues', async () => {
    directory = await mkdtemp(join(tmpdir(), 'features-'));
    const file = join(directory, 'nested', 'features.json');
    expect(await new FeatureFlags(file).get()).toEqual({ animations: true, autoInvestigation: false, autoRepositoryDetection: true, autoRecentDeployment: false });
    await new FeatureFlags(file).set({ animations: false, autoInvestigation: true, autoRepositoryDetection: false, inconnue: true } as never);
    expect(await new FeatureFlags(file).enabled('animations')).toBe(false);
    expect(await new FeatureFlags(file).enabled('autoInvestigation')).toBe(true);
    expect(await new FeatureFlags(file).enabled('autoRepositoryDetection')).toBe(false);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ version: 1, features: { animations: false, autoInvestigation: true, autoRepositoryDetection: false } });
  });

  it('revient aux valeurs par défaut si le fichier est corrompu', async () => {
    directory = await mkdtemp(join(tmpdir(), 'features-'));
    const file = join(directory, 'features.json');
    await writeFile(file, '{oops');
    expect(await new FeatureFlags(file).get()).toEqual({ animations: true, autoInvestigation: false, autoRepositoryDetection: true, autoRecentDeployment: false });
  });

  it('conserve la cible explicite du compte sans activer implicitement les vérifications', async () => {
    directory = await mkdtemp(join(tmpdir(), 'features-'));
    const file = join(directory, 'features.json');
    const flags = new FeatureFlags(file);
    const target = { accountKey: 'compte-a', environment: 'TI MIG' as const };
    expect(await flags.deploymentTarget()).toBeNull();
    await flags.set({ autoRecentDeployment: true }, target);
    expect(await new FeatureFlags(file).deploymentTarget()).toEqual(target);
    await flags.set({ autoRecentDeployment: false, autoInvestigation: true });
    expect(await new FeatureFlags(file).enabled('autoRecentDeployment')).toBe(false);
    expect(await new FeatureFlags(file).deploymentTarget()).toEqual(target);
  });
});
