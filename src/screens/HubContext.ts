import { createContext, useContext } from 'react';
import type { ResolvedAction } from '../actions/types.js';
import type { AppStore } from '../app-store.js';
import type { RepoContext } from '../context/types.js';
import type { LocalRunner } from '../runners/types.js';

export interface HubContextValue {
  repoContext: RepoContext;
  resolvedActions: ResolvedAction[];
  store: AppStore;
  localRunner: LocalRunner;
  exit: () => void;
}

export const HubContext = createContext<HubContextValue | null>(null);

export function useHub(): HubContextValue {
  const value = useContext(HubContext);
  if (!value) {
    throw new Error('useHub() doit etre appele sous <HubContext.Provider>');
  }
  return value;
}
