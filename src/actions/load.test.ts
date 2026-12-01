import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActionsFileError, loadActionsFile } from './load.js';

describe('loadActionsFile', () => {
  let dir: string;
  let filePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hub-actions-test-'));
    filePath = join(dir, 'hub.actions.yaml');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('charge un fichier valide', () => {
    writeFileSync(
      filePath,
      [
        'actions:',
        '  - id: bug',
        '    label: Bug',
        '    description: desc',
        '    agent: bug-fixer',
        '    modes: [local]',
        '    prompt: hello',
        '    allowTools: [write]',
      ].join('\n'),
    );
    const result = loadActionsFile(filePath);
    expect(result.actions).toHaveLength(1);
  });

  it('rejette un YAML invalide avec un message lisible', () => {
    writeFileSync(filePath, 'actions:\n  - id: bug\n    label: Bug\n');
    expect(() => loadActionsFile(filePath)).toThrow(ActionsFileError);
  });

  it('rejette des ids en double', () => {
    writeFileSync(
      filePath,
      [
        'actions:',
        '  - id: bug',
        '    label: Bug 1',
        '    description: desc',
        '    agent: bug-fixer',
        '    modes: [local]',
        '    prompt: hello',
        '    allowTools: [write]',
        '  - id: bug',
        '    label: Bug 2',
        '    description: desc',
        '    agent: bug-fixer',
        '    modes: [local]',
        '    prompt: hello',
        '    allowTools: [write]',
      ].join('\n'),
    );
    expect(() => loadActionsFile(filePath)).toThrow(/double/);
  });

  it('message d\'erreur clair si le fichier n\'existe pas', () => {
    expect(() => loadActionsFile(join(dir, 'absent.yaml'))).toThrow(ActionsFileError);
  });
});
