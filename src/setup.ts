import { execa } from 'execa';
import { AZURE_ORGANIZATION, HUB_CONFIG_PATH } from './config.js';

export interface SetupCheck {
  id: 'node' | 'git' | 'azure-cli' | 'copilot';
  label: string;
  required: boolean;
  ready: boolean;
  detail: string;
}

type Probe = (command: string, args: string[]) => Promise<{ stdout: string }>;

export function isSupportedNodeVersion(version: string): boolean {
  const [major, minor] = version.split('.').map(Number);
  return major === 20 ? minor! >= 19 : major === 22 ? minor! >= 12 : major! > 22;
}

async function probe(command: string, args: string[]) {
  return execa(command, args, { timeout: 5000, windowsHide: true });
}

async function checkCommand(
  id: SetupCheck['id'],
  label: string,
  command: string,
  args: string[],
  run: Probe,
): Promise<SetupCheck> {
  try {
    const result = await run(command, args);
    return { id, label, required: id !== 'azure-cli', ready: true, detail: result.stdout.trim().split(/\r?\n/)[0] || 'Disponible' };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { id, label, required: id !== 'azure-cli', ready: false, detail: 'Non installé ou absent du PATH.' };
    }
    return {
      id, label, required: id !== 'azure-cli', ready: false,
      detail: error instanceof Error && 'timedOut' in error && error.timedOut
        ? 'La vérification a dépassé le délai.'
        : 'Installation détectée, mais la commande de vérification a échoué.',
    };
  }
}

export async function getSetupStatus(run: Probe = probe) {
  const [git, azureCli, copilot] = await Promise.all([
    checkCommand('git', 'Git', 'git', ['--version'], run),
    checkCommand('azure-cli', 'Azure CLI', 'az', ['--version'], run),
    checkCommand('copilot', 'GitHub Copilot CLI', 'copilot', ['--version'], run),
  ]);
  const nodeReady = isSupportedNodeVersion(process.versions.node);
  return {
    organization: AZURE_ORGANIZATION,
    configPath: HUB_CONFIG_PATH,
    checks: [
      {
        id: 'node' as const, label: 'Node.js', required: true, ready: nodeReady,
        detail: nodeReady ? process.version : 'Version requise : 20.19+ ou 22.12+.',
      },
      git, azureCli, copilot,
    ],
  };
}
