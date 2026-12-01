import { describe, expect, it } from 'vitest';
import { assertNoForbiddenFlags, ForbiddenFlagError } from './guard.js';

describe('assertNoForbiddenFlags', () => {
  it('laisse passer une commande propre', () => {
    expect(() => assertNoForbiddenFlags(['-i', 'hello', '--agent', 'bug-fixer', '--allow-tool', 'write'])).not.toThrow();
  });

  it.each(['--allow-all', '--yolo', '--allow-all-tools', '--allow-all-paths', '--allow-all-urls'])(
    'rejette %s meme noye dans des arguments valides',
    (flag) => {
      expect(() => assertNoForbiddenFlags(['-i', 'hello', flag, '--agent', 'x'])).toThrow(ForbiddenFlagError);
    },
  );

  it('rejette COPILOT_ALLOW_ALL=true dans l\'environnement', () => {
    expect(() => assertNoForbiddenFlags(['-i', 'hello'], { COPILOT_ALLOW_ALL: 'true' })).toThrow(ForbiddenFlagError);
  });

  it('accepte un env sans COPILOT_ALLOW_ALL', () => {
    expect(() => assertNoForbiddenFlags(['-i', 'hello'], {})).not.toThrow();
  });
});
