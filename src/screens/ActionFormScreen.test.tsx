import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import type { ResolvedAction } from '../actions/types.js';
import { AppStore, createInitialState } from '../app-store.js';
import type { RepoContext } from '../context/types.js';
import type { LocalRunner } from '../runners/types.js';
import { App } from './App.js';
import { HubContext, type HubContextValue } from './HubContext.js';

const bugAction: ResolvedAction = {
  id: 'bug',
  label: '🐛 Bug',
  description: 'Reproduire et corriger',
  agent: 'bug-fixer',
  modes: ['local'],
  fields: [
    { name: 'ticket', label: 'Ticket', required: false },
    { name: 'description', label: 'Decris le bug', required: true, multiline: true },
    { name: 'context', label: 'Contexte', required: false },
  ],
  prompt: 'Ticket {{ticket}}: {{description}} ({{context}})',
  allowTools: ['write'],
  denyTools: [],
  effectiveAllowTools: ['write'],
  effectiveDenyTools: [],
  matchedStacks: [],
  destructive: false,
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

const noopRunner: LocalRunner = { run: async () => ({ ok: true, exitCode: 0, signal: null, durationMs: 0 }) };

function renderForm(store: AppStore) {
  const value: HubContextValue = {
    repoContext,
    resolvedActions: [bugAction],
    store,
    localRunner: noopRunner,
    exit: () => undefined,
  };
  return render(React.createElement(HubContext.Provider, { value }, React.createElement(App)));
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('ActionFormScreen', () => {
  it('saute le champ optionnel vide, bloque sur le champ requis vide, puis construit la commande', async () => {
    const store = new AppStore({ ...createInitialState(), screen: 'action-form', selectedActionId: 'bug' });
    const { stdin, lastFrame } = renderForm(store);
    await tick();

    // ticket (optionnel, vide) -> Tab avance directement
    stdin.write('\t');
    await tick();
    expect(lastFrame()).toContain('obligatoire');

    // on tape la description requise
    stdin.write('ca casse tout');
    await tick();
    stdin.write('\t');
    await tick();

    // contexte (optionnel) -> Tab termine le formulaire
    stdin.write('\t');
    await tick();

    expect(store.getState().screen).toBe('command-preview');
    expect(store.getState().builtCommand?.args[1]).toContain('ca casse tout');
  });

  it('Echap retourne a l’accueil', async () => {
    const store = new AppStore({ ...createInitialState(), screen: 'action-form', selectedActionId: 'bug' });
    const { stdin } = renderForm(store);
    await tick();

    stdin.write('');
    await tick();

    expect(store.getState().screen).toBe('home');
  });
});
