import { Box, Text } from 'ink';
import React from 'react';
import { ConfirmBar } from './components/ConfirmBar.js';
import { useHub } from './HubContext.js';
import { useAppStore } from './use-app-store.js';

export function CommandPreviewScreen(): React.JSX.Element {
  const { resolvedActions, store, localRunner } = useHub();
  const state = useAppStore(store);
  const [running, setRunning] = React.useState(false);

  const action = resolvedActions.find((a) => a.id === state.selectedActionId);
  const command = state.builtCommand;

  async function handleConfirm(confirmed: boolean): Promise<void> {
    if (!confirmed) {
      store.setState({ screen: 'action-form' });
      return;
    }
    if (!command) return;
    setRunning(true);
    const result = await localRunner.run(command);
    store.setState({ screen: 'result', lastResult: result });
  }

  if (!action || !command) {
    return <Text color="red">commande introuvable, Echap indisponible ici — relance `hub`.</Text>;
  }

  if (running) {
    // En pratique invisible : le handoff terminal (voir runners/local-runner.ts)
    // demonte Ink avant que `copilot` ne prenne reellement le terminal.
    return <Text>Lancement de copilot…</Text>;
  }

  return (
    <Box flexDirection="column">
      <Text bold>Apercu — {action.label}</Text>
      <Text>agent : {action.agent}</Text>
      <Text>outils autorises : {action.effectiveAllowTools.join(', ')}</Text>
      {action.effectiveDenyTools.length > 0 ? (
        <Text>outils refuses : {action.effectiveDenyTools.join(', ')}</Text>
      ) : null}
      <Box marginTop={1} flexDirection="column">
        <Text dimColor>commande exacte :</Text>
        <Text>{command.displayCommand}</Text>
      </Box>
      <ConfirmBar message="Lancer cette commande ?" onConfirm={handleConfirm} />
    </Box>
  );
}
