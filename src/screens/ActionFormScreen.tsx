import { Box, Text, useInput } from 'ink';
import React from 'react';
import { buildLocalCommand } from '../actions/build-command.js';
import type { FormFieldDef } from '../actions/types.js';
import { Field } from './components/Field.js';
import { useHub } from './HubContext.js';
import { useAppStore } from './use-app-store.js';

export function ActionFormScreen(): React.JSX.Element | null {
  const { repoContext, resolvedActions, store } = useHub();
  const state = useAppStore(store);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const action = resolvedActions.find((a) => a.id === state.selectedActionId);

  useInput((_input, key) => {
    if (key.escape) {
      store.setState({ screen: 'home', selectedActionId: null });
    }
  });

  React.useEffect(() => {
    if (action && action.fields.length === 0) {
      const command = buildLocalCommand(action, state.formValues, repoContext);
      store.setState({ screen: 'command-preview', builtCommand: command });
    }
    // volontaire : ne reagit qu'au changement d'action, pas a formValues.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action?.id]);

  if (!action) {
    return (
      <Box>
        <Text color="red">action introuvable, Echap pour revenir a l'accueil.</Text>
      </Box>
    );
  }
  if (action.fields.length === 0) {
    return null;
  }

  // Capture dans une const dediee : TS ne propage pas le narrowing d'un .find()
  // dans les fonctions imbriquees comme goNext() ci-dessous.
  const resolvedAction = action;
  const fields = resolvedAction.fields;
  const current = fields[activeIndex];

  function setFieldValue(name: FormFieldDef['name'], value: string): void {
    store.setState({ formValues: { ...state.formValues, [name]: value } });
  }

  function goNext(): void {
    if (current?.required && !(state.formValues[current.name] ?? '').trim()) {
      return;
    }
    if (activeIndex < fields.length - 1) {
      setActiveIndex(activeIndex + 1);
      return;
    }
    const missing = fields.find((f) => f.required && !(state.formValues[f.name] ?? '').trim());
    if (missing) {
      setActiveIndex(fields.indexOf(missing));
      return;
    }
    const command = buildLocalCommand(resolvedAction, state.formValues, repoContext);
    store.setState({ screen: 'command-preview', builtCommand: command });
  }

  return (
    <Box flexDirection="column">
      <Text bold>{resolvedAction.label}</Text>
      <Text dimColor>{resolvedAction.description}</Text>
      <Box marginTop={1} flexDirection="column">
        {fields.map((field, i) => (
          <Field
            key={field.name}
            label={field.label}
            value={state.formValues[field.name] ?? ''}
            onChange={(v) => setFieldValue(field.name, v)}
            onSubmit={goNext}
            active={i === activeIndex}
            multiline={field.multiline}
            required={field.required}
          />
        ))}
      </Box>
      {current?.required && !(state.formValues[current.name] ?? '').trim() ? (
        <Text color="yellow">Ce champ est obligatoire.</Text>
      ) : null}
      <Text dimColor>Echap: retour a l'accueil</Text>
    </Box>
  );
}
