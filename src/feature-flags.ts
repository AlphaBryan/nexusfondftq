import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';

/** Fonctionnalités optionnelles que chaque développeur active dans son compte. */
export const FEATURES = [
  {
    id: 'animations',
    name: 'Animations',
    description: 'Active les animations de Dragon Board. La préférence de réduction des animations de ton système reste prioritaire.',
    default: true,
  },
  {
    id: 'autoInvestigation',
    name: 'Investigation automatique des bugs',
    description: 'Lance l’investigation en lecture seule de chaque bug ou issue Logic App qui t’est assigné, un à la fois, dès que son dépôt est retenu (détecté automatiquement ou validé par toi), son clone local vérifié et Copilot connecté (Azure CLI conseillé pour lire les exécutions). Les captures du ticket ne sont pas transmises en mode automatique (relance manuelle pour les inclure). Rien n’est modifié dans la Logic App, Azure ou le code.',
    default: false,
  },
  {
    id: 'autoRepositoryDetection',
    name: 'Détection automatique des dépôts',
    description: 'Recherche les dépôts concernés et retient les résultats sans confirmation systématique. Invalide un résultat depuis Actions. Les validations manuelles restent prioritaires. Désactiver cette option arrête les recherches, sans effacer tes choix.',
    default: true,
  },
  {
    id: 'autoRecentDeployment',
    name: 'Vérification automatique des MR récentes',
    description: 'Vérifie le déploiement des MR terminées créées cette semaine, du lundi au dimanche, dans l’environnement choisi. Une vérification à la fois, uniquement sans résultat existant ; les échecs ne sont pas relancés automatiquement. Les autorisations Copilot restent soumises à ton accord.',
    default: false,
  },
] as const;

export type FeatureId = typeof FEATURES[number]['id'];
export type FeatureValues = Record<FeatureId, boolean>;

const deploymentTargetSchema = z.object({
  accountKey: z.string().min(1), environment: z.enum(['TI', 'TI MIG']),
}).strict();
export type AutoDeploymentTarget = z.infer<typeof deploymentTargetSchema>;
const fileSchema = z.object({
  version: z.literal(1), features: z.record(z.string(), z.boolean()),
  deploymentTarget: deploymentTargetSchema.optional(),
}).strict();

export class FeatureFlags {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file = join(homedir(), '.nexus-fondftq', 'features.json')) {}

  async get(): Promise<FeatureValues> {
    const stored = await this.read();
    return Object.fromEntries(FEATURES.map((feature) => [feature.id, stored.features[feature.id] ?? feature.default])) as FeatureValues;
  }

  async enabled(id: FeatureId): Promise<boolean> {
    return (await this.get())[id];
  }

  async deploymentTarget(): Promise<AutoDeploymentTarget | null> {
    return (await this.read()).deploymentTarget ?? null;
  }

  async set(changes: Partial<FeatureValues>, target?: AutoDeploymentTarget): Promise<FeatureValues> {
    const task = this.queue.then(async () => {
      const stored = await this.read();
      const features = { ...stored.features };
      for (const feature of FEATURES) if (typeof changes[feature.id] === 'boolean') features[feature.id] = changes[feature.id]!;
      const deploymentTarget = target ? deploymentTargetSchema.parse(target) : stored.deploymentTarget;
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}-${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, features, ...(deploymentTarget ? { deploymentTarget } : {}) }), { mode: 0o600 });
        await rename(temporary, this.file);
      } finally { await rm(temporary, { force: true }); }
    });
    this.queue = task.catch(() => undefined);
    await task;
    return this.get();
  }

  private async read(): Promise<z.infer<typeof fileSchema>> {
    let text: string;
    try { text = await readFile(this.file, 'utf8'); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return { version: 1, features: {} };
      throw error;
    }
    try { return fileSchema.parse(JSON.parse(text) as unknown); }
    catch { return { version: 1, features: {} }; }
  }
}
