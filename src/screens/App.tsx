import React from 'react';
import type { ScreenName } from '../app-store.js';
import { ActionFormScreen } from './ActionFormScreen.js';
import { CommandPreviewScreen } from './CommandPreviewScreen.js';
import { HomeScreen } from './HomeScreen.js';
import { useHub } from './HubContext.js';
import { ResultScreen } from './ResultScreen.js';
import { useAppStore } from './use-app-store.js';

const SCREENS: Record<ScreenName, React.ComponentType> = {
  home: HomeScreen,
  'action-form': ActionFormScreen,
  'command-preview': CommandPreviewScreen,
  result: ResultScreen,
};

export function App(): React.JSX.Element {
  const { store } = useHub();
  const state = useAppStore(store);
  const Screen = SCREENS[state.screen];
  return <Screen />;
}
