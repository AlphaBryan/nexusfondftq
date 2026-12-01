import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { BuiltCommand, ResolvedAction } from '../actions/types.js';
import { AppStore, createInitialState } from '../app-store.js';
import type { RepoContext } from '../context/types.js';
import type { LocalRunner, RunResult } from '../runners/types.js';
import { App } from './App.js';
import { HubContext, type HubContextValue } from './HubContext.js';

const bugAction: ResolvedAction = {
  id: 'bug',
  label: '🐛 Bug',
  description: 'desc',
  agent: 'bug-fixer',
  modes: ['local'],
  fields: [{ name: 'description', label: 'Decris', required: true }],
  prompt: 'p',
  allowTools: ['write'],
  denyTools: [],
  effectiveAllowTools: ['write', 'shell(git diff)'],
  effectiveDenyTools: [],
  matchedStacks: [],
  destructive: false,
};

const builtCommand: BuiltCommand = {
  executable: 'copilot',
  args: ['-i', 'hello', '--agent', 'bug-fixer'],
  cwd: '/repo',
  displayCommand: 'copilot -i "hello" --agent bug-fixer',
};

const repoContext: RepoContext = {
  inGitRepo: true,
  rootDir: '/repo',
  cwd: '/repo',
  remote: { owner: 'acme', repo: 'widgets', url: 'https://github.com/acme/widgets.git' },
  branch: 'main',
  isClean: true,
  detectedStacks: [],
  detectedMarkers: {},
};

const tick = () => new Promise((r) => setTimeout(r, 0));

function renderPreview(store: AppStore, localRunner: LocalRunner) {
  const value: HubContextValue = {
    repoContext,
    resolvedActions: [bugAction],
    store,
    localRunner,
    exit: () => undefined,
  };
  return render(React.createElement(HubContext.Provider, { value }, React.createElement(App)));
}

describe('CommandPreviewScreen', () => {
  it('affiche la commande exacte et les outils autorises', () => {
    const store = new AppStore({
      ...createInitialState(),
      screen: 'command-preview',
      selectedActionId: 'bug',
      builtCommand,
    });
    const noopRunner: LocalRunner = { run: async () => ({ ok: true, exitCode: 0, signal: null, durationMs: 0 }) };
    const { lastFrame } = renderPreview(store, noopRunner);

    expect(lastFrame()).toContain('copilot -i "hello" --agent bug-fixer');
    expect(lastFrame()).toContain('shell(git diff)');
  });

  it('"Non" renvoie au formulaire sans lancer le runner', async () => {
    const store = new AppStore({
      ...createInitialState(),
      screen: 'command-preview',
      selectedActionId: 'bug',
      builtCommand,
    });
    const run = vi.fn();
    const { stdin } = renderPreview(store, { run });
    await tick();

    stdin.write('n');
    await tick();

    expect(run).not.toHaveBeenCalled();
    expect(store.getState().screen).toBe('action-form');
  });

  it('"Oui" appelle le LocalRunner et bascule sur le resultat', async () => {
    const store = new AppStore({
      ...createInitialState(),
      screen: 'command-preview',
      selectedActionId: 'bug',
      builtCommand,
    });
    const result: RunResult = { ok: true, exitCode: 0, signal: null, durationMs: 42 };
    const run = vi.fn<(cmd: BuiltCommand) => Promise<RunResult>>().mockResolvedValue(result);
    const { stdin } = renderPreview(store, { run });
    await tick();

    stdin.write('y');
    await tick();
    await tick();

    expect(run).toHaveBeenCalledWith(builtCommand);
    expect(store.getState().screen).toBe('result');
    expect(store.getState().lastResult).toEqual(result);
  });
});
