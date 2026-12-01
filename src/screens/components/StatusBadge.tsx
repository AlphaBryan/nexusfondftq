import { Text } from 'ink';
import React from 'react';

export function StatusBadge({ isClean }: { isClean: boolean }): React.JSX.Element {
  return isClean ? (
    <Text color="green">propre</Text>
  ) : (
    <Text color="yellow">modifications non commitees</Text>
  );
}
