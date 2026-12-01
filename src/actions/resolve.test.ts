import { describe, expect, it } from 'vitest';
import { resolveAction } from './resolve.js';
import type { RawAction } from './types.js';

function makeRawAction(overrides: Partial<RawAction> = {}): RawAction {
  return {
    id: 'bug',
    label: 'Bug',
    description: 'desc',
    agent: 'bug-fixer',
    modes: ['local'],
    fields: [],
    prompt: 'hello',
    allowTools: ['write', 'shell(git diff)'],
    denyTools: [],
    stackOverrides: {
      npm: { allowTools: ['shell(npm:*)'] },
      dotnet: { allowTools: ['shell(dotnet:*)'] },
    },
    destructive: false,
    ...overrides,
  };
}

describe('resolveAction', () => {
  it('ne garde que les allowTools de base quand aucune stack n\'est detectee', () => {
    const resolved = resolveAction(makeRawAction(), []);
    expect(resolved.effectiveAllowTools).toEqual(['write', 'shell(git diff)']);
    expect(resolved.matchedStacks).toEqual([]);
  });

  it('fait l\'union des allowTools de base et de la stack detectee', () => {
    const resolved = resolveAction(makeRawAction(), ['npm']);
    expect(resolved.effectiveAllowTools).toEqual(['write', 'shell(git diff)', 'shell(npm:*)']);
    expect(resolved.matchedStacks).toEqual(['npm']);
  });

  it('fait l\'union pour plusieurs stacks detectees (monorepo)', () => {
    const resolved = resolveAction(makeRawAction(), ['npm', 'dotnet']);
    expect(resolved.effectiveAllowTools).toEqual([
      'write',
      'shell(git diff)',
      'shell(npm:*)',
      'shell(dotnet:*)',
    ]);
  });

  it('ignore les stacks detectees sans override declare pour cette action', () => {
    const resolved = resolveAction(makeRawAction(), ['npm', 'maven']);
    expect(resolved.matchedStacks).toEqual(['npm']);
  });

  it('deduplique si une stack rajoute un tool deja present en base', () => {
    const raw = makeRawAction({
      allowTools: ['write', 'shell(npm:*)'],
      stackOverrides: { npm: { allowTools: ['shell(npm:*)'] } },
    });
    const resolved = resolveAction(raw, ['npm']);
    expect(resolved.effectiveAllowTools).toEqual(['write', 'shell(npm:*)']);
  });
});
