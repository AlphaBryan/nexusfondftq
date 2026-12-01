import type { BuiltCommand, FormValues } from './actions/types.js';
import type { RunResult } from './runners/types.js';

export type ScreenName = 'home' | 'action-form' | 'command-preview' | 'result';

export interface AppState {
  screen: ScreenName;
  selectedActionId: string | null;
  formValues: FormValues;
  builtCommand: BuiltCommand | null;
  lastResult: RunResult | null;
}

type Listener = () => void;

export function createInitialState(): AppState {
  return {
    screen: 'home',
    selectedActionId: null,
    formValues: {},
    builtCommand: null,
    lastResult: null,
  };
}

/**
 * Store externe a React expres : pendant le handoff terminal (voir
 * runners/local-runner.ts), l'arbre Ink entier est demonte puis remonte.
 * Un useState() local serait perdu au remount ; cet objet survit parce
 * qu'il vit hors de l'arbre React.
 */
export class AppStore {
  private state: AppState;
  private readonly listeners = new Set<Listener>();

  constructor(initial: AppState = createInitialState()) {
    this.state = initial;
  }

  getState = (): AppState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setState(partial: Partial<AppState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  reset(): void {
    this.setState(createInitialState());
  }
}
