import type { StackId } from '../context/types.js';
import { ToolSpecSchema } from './schema.js';
import type { RawAction, ResolvedAction, ToolSpec } from './types.js';

function dedupeValidated(specs: ToolSpec[]): ToolSpec[] {
  const unique = Array.from(new Set(specs));
  for (const spec of unique) {
    ToolSpecSchema.parse(spec);
  }
  return unique;
}

export function resolveAction(raw: RawAction, detectedStacks: StackId[]): ResolvedAction {
  const matchedStacks = detectedStacks.filter((stackId) => stackId in raw.stackOverrides);

  const allowTools = [...raw.allowTools];
  const denyTools = [...raw.denyTools];

  for (const stackId of matchedStacks) {
    const override = raw.stackOverrides[stackId];
    allowTools.push(...(override?.allowTools ?? []));
    denyTools.push(...(override?.denyTools ?? []));
  }

  const { stackOverrides, ...rest } = raw;
  void stackOverrides;

  return {
    ...rest,
    effectiveAllowTools: dedupeValidated(allowTools),
    effectiveDenyTools: dedupeValidated(denyTools),
    matchedStacks,
  };
}
