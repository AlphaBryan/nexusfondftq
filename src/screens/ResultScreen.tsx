import { Box, Text, useInput } from 'ink';
import React from 'react';
import { useHub } from './HubContext.js';
import { useAppStore } from './use-app-store.js';

export function ResultScreen(): React.JSX.Element {
  const { store, exit } = useHub();
  const state = useAppStore(store);
  const result = state.lastResult;

  useInput((input, key) => {
    if (key.escape || input.toLowerCase() === 'r') {
      store.reset();
    } else if (input.toLowerCase() === 'q') {
      exit();
    }
  });

  return (
    <Box flexDirection="column">
      {result?.ok ? (
        <Text color="green">Termine avec succes.</Text>
      ) : (
        <Text color="red">Termine avec une erreur.</Text>
      )}
      {result ? (
        <Text dimColor>
          code de sortie: {result.exitCode ?? `(signal ${result.signal})`} · {result.durationMs} ms
        </Text>
      ) : null}
      {result?.errorMessage ? <Text color="red">{result.errorMessage}</Text> : null}
      <Box marginTop={1}>
        <Text dimColor>r: retour a l'accueil · q: quitter</Text>
      </Box>
    </Box>
  );
}
