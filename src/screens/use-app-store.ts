import { useSyncExternalStore } from 'react';
import type { AppState, AppStore } from '../app-store.js';

export function useAppStore(store: AppStore): AppState {
  return useSyncExternalStore(store.subscribe, store.getState);
}
