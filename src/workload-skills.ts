import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { detectWorkload } from '../public/work-items.js';
import { HUB_REPO_ROOT } from './paths.js';

const SKILLS = {
  'logic-app': 'analyse-logic-app',
  'azure-function': 'analyse-azure-function',
  microservice: 'analyse-microservice',
} as const;

export type Workload = Exclude<ReturnType<typeof detectWorkload>, null>;

export async function workloadSkill(title: string): Promise<{ workload: Workload; name: string; content: string } | null> {
  const workload = detectWorkload(title);
  if (!workload) return null;
  const name = SKILLS[workload];
  const raw = await readFile(join(HUB_REPO_ROOT, 'skills', name, 'SKILL.md'), 'utf8');
  const content = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
  if (!content) throw new Error(`Le skill ${name} est vide.`);
  return { workload, name, content };
}
