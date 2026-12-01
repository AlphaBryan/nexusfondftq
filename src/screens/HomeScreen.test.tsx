import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import type { ResolvedAction } from '../actions/types.js';
import { AppStore } from '../app-store.js';
import type { RepoContext } from '../context/types.js';
import type { LocalRunner } from '../runners/types.js';
import { App } from './App.js';
import { HubContext, type HubContextValue } from './HubContext.js';

const DOWN_ARROW = '[B';
const ENTER = '\r';

function makeAction(id: string, label: string, fields: ResolvedAction['fields'] = []): ResolvedAction {
  return {
    id,
    label,
    description: `desc ${id}`,
    agent: `${id}-agent`,
    modes: ['local'],
    fields,
    prompt: 'p',
    allowTools: ['write'],
    denyTools: [],
    effectiveAllowTools: ['write'],
    effectiveDenyTools: [],
    matchedStacks: [],
    destructive: false,
  };
}

const repoContext: RepoContext = {
  inGitRepo: true,
  rootDir: '/repo',
  cwd: '/repo',
  remote: { owner: 'acme', repo: 'widgets', url: 'https://github.com/acme/widgets.git' },
  branch: 'main',
  isClean: true,
  detectedStacks: ['npm'],
  detectedMarkers: {},
};

const noopRunner: LocalRunner = { run: async () => ({ ok: true, exitCode: 0, signal: null, durationMs: 0 }) };

function renderHome(store: AppStore) {
  const value: HubContextValue = {
    repoContext,
    resolvedActions: [
      makeAction('bug', '🐛 Bug', [{ name: 'description', label: 'Decris', required: true }]),
      makeAction('review', '🔍 Review'),
    ],
    store,
    localRunner: noopRunner,
    exit: () => undefined,
  };
  return render(React.createElement(HubContext.Provider, { value }, React.createElement(App)));
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('HomeScreen', () => {
  it('affiche le repo, la branche et les actions disponibles', () => {
    const store = new AppStore();
    const { lastFrame } = renderHome(store);
    const frame = lastFrame();
    expect(frame).toContain('acme/widgets');
    expect(frame).toContain('main');
    expect(frame).toContain('Bug');
    expect(frame).toContain('Review');
  });

  it('fleche bas puis Entree selectionne la 2e action', async () => {
    const store = new AppStore();
    const { stdin } = renderHome(store);
    await tick(); // laisse Ink attacher useInput avant d'ecrire

    stdin.write(DOWN_ARROW);
    await tick();
    stdin.write(ENTER);
    await tick();

    expect(store.getState().selectedActionId).toBe('review');
    expect(store.getState().screen).toBe('command-preview');
  });

  it('Entree immediate selectionne la 1ere action', async () => {
    const store = new AppStore();
    const { stdin } = renderHome(store);
    await tick();

    stdin.write(ENTER);
    await tick();

    expect(store.getState().selectedActionId).toBe('bug');
    expect(store.getState().screen).toBe('action-form');
  });
});
