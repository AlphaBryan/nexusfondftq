import { Box, Text, useInput } from 'ink';
import React from 'react';

interface Props {
  message: string;
  onConfirm: (confirmed: boolean) => void;
}

export function ConfirmBar({ message, onConfirm }: Props): React.JSX.Element {
  const [yes, setYes] = React.useState(true);

  useInput((input, key) => {
    if (key.leftArrow || key.rightArrow) {
      setYes((y) => !y);
      return;
    }
    if (key.return) {
      onConfirm(yes);
      return;
    }
    const lower = input.toLowerCase();
    if (lower === 'y' || lower === 'o') {
      onConfirm(true);
      return;
    }
    if (lower === 'n' || key.escape) {
      onConfirm(false);
    }
  });

  return (
    <Box marginTop={1}>
      <Text>{message} </Text>
      <Text color={yes ? 'green' : undefined} bold={yes} inverse={yes}>
        {' Oui '}
      </Text>
      <Text> </Text>
      <Text color={!yes ? 'red' : undefined} bold={!yes} inverse={!yes}>
        {' Non '}
      </Text>
    </Box>
  );
}
