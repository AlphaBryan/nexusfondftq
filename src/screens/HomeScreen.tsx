import { Box, Text, useInput } from 'ink';
import React from 'react';
import { SelectList } from './components/SelectList.js';
import { StatusBadge } from './components/StatusBadge.js';
import { useHub } from './HubContext.js';

export function HomeScreen(): React.JSX.Element {
  const { repoContext, resolvedActions, store, exit } = useHub();

  useInput((input) => {
    if (input.toLowerCase() === 'q') {
      exit();
    }
  });

  if (!repoContext.inGitRepo) {
    return (
      <Box flexDirection="column">
        <Text bold>copilot-hub</Text>
        <Text color="yellow">hub n'est pas lance depuis un repo git.</Text>
        <Text>Clone le repo sur lequel tu veux travailler, puis relance `hub` depuis ce dossier.</Text>
        <Text dimColor>q: quitter</Text>
      </Box>
    );
  }

  const repoLabel = repoContext.remote
    ? `${repoContext.remote.owner}/${repoContext.remote.repo}`
    : '(sans remote origin)';
  const items = resolvedActions
    .filter((action) => action.modes.includes('local'))
    .map((action) => ({ id: action.id, label: action.label }));

  return (
    <Box flexDirection="column">
      <Text bold>copilot-hub</Text>
      <Box marginBottom={1}>
        <Text>
          {repoLabel} · branche <Text bold>{repoContext.branch}</Text> ·{' '}
          <StatusBadge isClean={repoContext.isClean} />
          {repoContext.detectedStacks.length > 0
            ? ` · stack: ${repoContext.detectedStacks.join(', ')}`
            : ''}
        </Text>
      </Box>
      <SelectList
        items={items}
        onSelect={(id) => store.setState({ screen: 'action-form', selectedActionId: id, formValues: {} })}
      />
      <Box marginTop={1}>
        <Text dimColor>↑↓ naviguer · Entree choisir · q quitter</Text>
      </Box>
    </Box>
  );
}
