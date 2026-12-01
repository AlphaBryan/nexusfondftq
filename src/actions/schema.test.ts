import { describe, expect, it } from 'vitest';
import { ActionsFileSchema, ModelSchema, ToolSpecSchema } from './schema.js';

describe('ToolSpecSchema', () => {
  it.each(['write', 'shell(git:*)', 'shell(git push)', 'url(github.com)', 'MyMCP(my_tool)'])(
    'accepte une forme valide: %s',
    (spec) => {
      expect(() => ToolSpecSchema.parse(spec)).not.toThrow();
    },
  );

  it.each(['--allow-all', '--yolo', '--allow-all-tools', '--allow-all-paths', '--allow-all-urls', '-x', ''])(
    'rejette toujours: %s',
    (spec) => {
      expect(() => ToolSpecSchema.parse(spec)).toThrow();
    },
  );
});

describe('ModelSchema', () => {
  it('accepte un nom de modele plausible', () => {
    expect(() => ModelSchema.parse('claude-sonnet-4.6')).not.toThrow();
  });

  it('rejette une chaine vide', () => {
    expect(() => ModelSchema.parse('')).toThrow();
  });
});

describe('ActionsFileSchema', () => {
  const minimalValid = {
    stacks: { npm: { markers: ['package.json'] } },
    actions: [
      {
        id: 'bug',
        label: 'Bug',
        description: 'desc',
        agent: 'bug-fixer',
        modes: ['local'],
        prompt: 'hello {{description}}',
        allowTools: ['write'],
      },
    ],
  };

  it('accepte un fichier minimal valide avec des defauts raisonnables', () => {
    const result = ActionsFileSchema.parse(minimalValid);
    expect(result.actions[0]?.fields).toEqual([]);
    expect(result.actions[0]?.destructive).toBe(false);
    expect(result.actions[0]?.denyTools).toEqual([]);
  });

  it('rejette une action sans "prompt"', () => {
    const invalid = { ...minimalValid, actions: [{ ...minimalValid.actions[0], prompt: undefined }] };
    expect(() => ActionsFileSchema.parse(invalid)).toThrow();
  });

  it('rejette un allowTools contenant --allow-all', () => {
    const invalid = {
      ...minimalValid,
      actions: [{ ...minimalValid.actions[0], allowTools: ['--allow-all'] }],
    };
    expect(() => ActionsFileSchema.parse(invalid)).toThrow();
  });
});
