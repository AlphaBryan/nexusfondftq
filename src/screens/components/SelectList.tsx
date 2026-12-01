import { Box, Text, useInput } from 'ink';
import React from 'react';

export interface SelectItem {
  id: string;
  label: string;
}

interface Props {
  items: SelectItem[];
  onSelect: (id: string) => void;
}

function stripLeadingEmoji(label: string): string {
  return label.replace(/^[^\w]+/, '');
}

export function SelectList({ items, onSelect }: Props): React.JSX.Element {
  const [index, setIndex] = React.useState(0);

  useInput((input, key) => {
    if (key.upArrow) {
      setIndex((i) => (i - 1 + items.length) % items.length);
      return;
    }
    if (key.downArrow) {
      setIndex((i) => (i + 1) % items.length);
      return;
    }
    if (key.return) {
      const item = items[index];
      if (item) onSelect(item.id);
      return;
    }
    if (input.length === 1 && /[a-z0-9]/i.test(input)) {
      const match = items.findIndex((item) =>
        stripLeadingEmoji(item.label).toLowerCase().startsWith(input.toLowerCase()),
      );
      if (match >= 0) setIndex(match);
    }
  });

  return (
    <Box flexDirection="column">
      {items.map((item, i) => (
        <Text key={item.id} color={i === index ? 'cyan' : undefined} bold={i === index}>
          {i === index ? '❯ ' : '  '}
          {item.label}
        </Text>
      ))}
    </Box>
  );
}
