import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectStacks } from './stack.js';

const STACK_DEFS = {
  npm: { markers: ['package.json'] },
  dotnet: { markers: ['*.csproj', '*.sln'] },
  maven: { markers: ['pom.xml'] },
};

describe('detectStacks', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hub-stack-test-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('ne detecte aucune stack dans un dossier vide', async () => {
    const result = await detectStacks(dir, STACK_DEFS);
    expect(result.detectedStacks).toEqual([]);
  });

  it('detecte npm via package.json', async () => {
    writeFileSync(join(dir, 'package.json'), '{}');
    const result = await detectStacks(dir, STACK_DEFS);
    expect(result.detectedStacks).toEqual(['npm']);
    expect(result.detectedMarkers.npm).toEqual(['package.json']);
  });

  it('detecte plusieurs stacks a la fois (monorepo)', async () => {
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(join(dir, 'app.csproj'), '<Project />');
    const result = await detectStacks(dir, STACK_DEFS);
    expect(result.detectedStacks.sort()).toEqual(['dotnet', 'npm']);
  });
});
