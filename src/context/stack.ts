import fg from 'fast-glob';
import type { StackDef, StackId } from './types.js';

const MAX_SCAN_DEPTH = 4;

export interface StackDetectionResult {
  detectedStacks: StackId[];
  detectedMarkers: Record<StackId, string[]>;
}

export async function detectStacks(
  cwd: string,
  stackDefs: Record<StackId, StackDef>,
): Promise<StackDetectionResult> {
  const detectedStacks: StackId[] = [];
  const detectedMarkers: Record<StackId, string[]> = {};

  for (const [stackId, def] of Object.entries(stackDefs)) {
    const matches = await fg(def.markers, {
      cwd,
      deep: MAX_SCAN_DEPTH,
      onlyFiles: true,
      dot: false,
      ignore: ['**/node_modules/**', '**/.git/**', '**/bin/**', '**/obj/**'],
    });
    if (matches.length > 0) {
      detectedStacks.push(stackId);
      detectedMarkers[stackId] = matches;
    }
  }

  return { detectedStacks, detectedMarkers };
}
