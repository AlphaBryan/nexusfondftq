import { Box, Text, useInput } from 'ink';
import React from 'react';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  active: boolean;
  multiline?: boolean;
  required?: boolean;
}

export function Field({ label, value, onChange, onSubmit, active, multiline, required }: Props): React.JSX.Element {
  useInput(
    (input, key) => {
      if (key.tab) {
        onSubmit();
        return;
      }
      if (key.return) {
        if (multiline) {
          onChange(`${value}\n`);
        } else {
          onSubmit();
        }
        return;
      }
      if (key.backspace || key.delete) {
        onChange(value.slice(0, -1));
        return;
      }
      if (key.ctrl || key.meta || key.escape) {
        return;
      }
      if (input) {
        onChange(value + input);
      }
    },
    { isActive: active },
  );

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text color={active ? 'cyan' : undefined}>
        {label}
        {required ? ' *' : ''}
        {active ? '  (Tab: champ suivant · Entree: ' + (multiline ? 'nouvelle ligne' : 'valider') + ')' : ''}
      </Text>
      <Box borderStyle="round" borderColor={active ? 'cyan' : 'gray'} paddingX={1} minHeight={multiline ? 3 : 1}>
        <Text>
          {value}
          {active ? '█' : ''}
        </Text>
      </Box>
    </Box>
  );
}
