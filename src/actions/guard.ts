const FORBIDDEN_FLAGS = new Set([
  '--allow-all',
  '--yolo',
  '--allow-all-tools',
  '--allow-all-paths',
  '--allow-all-urls',
]);

export class ForbiddenFlagError extends Error {}

/**
 * Derniere ligne de defense (ceinture + bretelles) : Dragon Slayers Board ne doit
 * JAMAIS generer une commande qui court-circuite le moindre privilege,
 * meme si un bug amont (YAML malveillant, erreur de merge de stack) en
 * produirait une.
 */
export function assertNoForbiddenFlags(args: string[], env: NodeJS.ProcessEnv = process.env): void {
  const found = args.find((arg) => FORBIDDEN_FLAGS.has(arg));
  if (found) {
    throw new ForbiddenFlagError(`flag interdit detecte dans la commande generee: ${found}`);
  }
  if (env.COPILOT_ALLOW_ALL === 'true') {
    throw new ForbiddenFlagError('COPILOT_ALLOW_ALL=true est interdit dans l\'environnement de Dragon Slayers Board');
  }
}
