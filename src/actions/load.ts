import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { ZodError } from 'zod';
import { ActionsFileSchema } from './schema.js';
import type { ActionsFile } from './types.js';

export class ActionsFileError extends Error {}

function formatZodError(error: ZodError, filePath: string): string {
  const lines = error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(racine)';
    return `  - ${path}: ${issue.message}`;
  });
  return `${filePath} invalide :\n${lines.join('\n')}`;
}

export function loadActionsFile(filePath: string): ActionsFile {
  let raw: unknown;
  try {
    const text = readFileSync(filePath, 'utf8');
    raw = parseYaml(text);
  } catch (error) {
    throw new ActionsFileError(
      `Impossible de lire/parser ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const result = ActionsFileSchema.safeParse(raw);
  if (!result.success) {
    throw new ActionsFileError(formatZodError(result.error, filePath));
  }

  const seenIds = new Set<string>();
  for (const action of result.data.actions) {
    if (seenIds.has(action.id)) {
      throw new ActionsFileError(`${filePath} invalide :\n  - actions: id en double "${action.id}"`);
    }
    seenIds.add(action.id);
  }

  return result.data;
}
