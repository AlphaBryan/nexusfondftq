import type { StackDef, StackId } from '../context/types.js';

export type ToolSpec = string;
export type ActionMode = 'local' | 'cloud';

export interface FormFieldDef {
  name: 'ticket' | 'description' | 'context';
  label: string;
  required: boolean;
  multiline?: boolean;
}

export interface StackOverride {
  allowTools?: ToolSpec[];
  denyTools?: ToolSpec[];
}

export interface RawAction {
  id: string;
  label: string;
  description: string;
  agent: string;
  model?: string;
  modes: ActionMode[];
  fields: FormFieldDef[];
  prompt: string;
  allowTools: ToolSpec[];
  denyTools: ToolSpec[];
  stackOverrides: Record<StackId, StackOverride>;
  destructive: boolean;
}

export interface ActionsFile {
  stacks: Record<StackId, StackDef>;
  actions: RawAction[];
}

export interface ResolvedAction extends Omit<RawAction, 'stackOverrides'> {
  effectiveAllowTools: ToolSpec[];
  effectiveDenyTools: ToolSpec[];
  matchedStacks: StackId[];
}

export type FormValues = Partial<Record<FormFieldDef['name'], string>>;

export interface BuiltCommand {
  executable: 'copilot';
  args: string[];
  cwd: string;
  displayCommand: string;
}

export interface CloudTaskPayload {
  prompt: string;
  model?: string;
}
