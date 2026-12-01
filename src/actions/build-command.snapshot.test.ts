import { describe, expect, it } from 'vitest';
import type { RepoContext } from '../context/types.js';
import { buildLocalCommand } from './build-command.js';
import { loadActionsFile } from './load.js';
import { resolveAction } from './resolve.js';
import { ACTIONS_FILE_PATH } from '../paths.js';

const FORBIDDEN = /--allow-all|--yolo/;

// Combinaisons de stacks representatives (pas le powerset complet, le
// hub.actions.yaml reel n'a que 3 stacks pour l'instant).
const STACK_COMBINATIONS: string[][] = [[], ['npm'], ['dotnet'], ['maven'], ['npm', 'dotnet']];

const fakeRepoContext = (stacks: string[]): RepoContext => ({
  inGitRepo: true,
  rootDir: '/fake/repo',
  cwd: '/fake/repo',
  remote: { owner: 'acme', repo: 'widgets', url: 'https://github.com/acme/widgets.git' },
  branch: 'feature/x',
  isClean: true,
  detectedStacks: stacks,
  detectedMarkers: {},
});

describe('garde-fou: aucune commande generee ne contient jamais --allow-all/--yolo', () => {
  const file = loadActionsFile(ACTIONS_FILE_PATH);

  for (const raw of file.actions) {
    for (const stacks of STACK_COMBINATIONS) {
      it(`action "${raw.id}" avec stacks ${JSON.stringify(stacks)}`, () => {
        const resolved = resolveAction(raw, stacks);
        const command = buildLocalCommand(
          resolved,
          { description: 'texte de test', ticket: 'TCK-1', context: 'ctx' },
          fakeRepoContext(stacks),
        );

        expect(command.args.join(' ')).not.toMatch(FORBIDDEN);
        expect(command.args).not.toContain('--allow-all-tools');
        expect(command.args).not.toContain('--allow-all-paths');
        expect(command.args).not.toContain('--allow-all-urls');
        expect(command.executable).toBe('copilot');
      });
    }
  }

  it('toutes les actions reelles du hub.actions.yaml ont au moins un allowTool', () => {
    for (const raw of file.actions) {
      expect(raw.allowTools.length + Object.keys(raw.stackOverrides).length).toBeGreaterThan(0);
    }
  });

  it('snapshot des argv generes pour "bug" sans stack detectee', () => {
    const raw = file.actions.find((a) => a.id === 'bug');
    expect(raw).toBeDefined();
    const resolved = resolveAction(raw!, []);
    const command = buildLocalCommand(resolved, { description: 'texte de test' }, fakeRepoContext([]));
    expect(command.args).toMatchSnapshot();
  });
});
