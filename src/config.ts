import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const configSchema = z.object({
  azureOrganization: z.string().url(),
}).strict();

export const HUB_CONFIG_PATH = process.env.NEXUS_HUB_CONFIG?.trim()
  || join(homedir(), '.nexus-fondftq', 'config.json');

function normalizeOrganization(value: string): string {
  const parsed = new URL(value);
  const validHost = parsed.hostname === 'dev.azure.com'
    || parsed.hostname.endsWith('.visualstudio.com');
  const account = parsed.hostname === 'dev.azure.com'
    ? parsed.pathname.split('/').filter(Boolean)[0]
    : parsed.hostname.slice(0, -'.visualstudio.com'.length);
  if (parsed.protocol !== 'https:' || !validHost || parsed.username || parsed.password
    || parsed.search || parsed.hash || (parsed.hostname.endsWith('.visualstudio.com') && parsed.pathname !== '/')
    || parsed.pathname.split('/').filter(Boolean).length > 1
    || !account || !/^[a-z0-9][a-z0-9.-]*$/i.test(account)
    || (parsed.hostname === 'dev.azure.com' && parsed.pathname.split('/').filter(Boolean).length !== 1)) {
    throw new Error('azureOrganization doit être une URL HTTPS d’organisation Azure DevOps.');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function parseHubConfig(value: unknown): string {
  const config = configSchema.safeParse(value);
  if (!config.success) {
    throw new Error('azureOrganization est obligatoire et aucun autre champ n’est accepté.');
  }
  return normalizeOrganization(config.data.azureOrganization);
}

export function stripAzureOrganizationPath(pathname: string, organization = AZURE_ORGANIZATION): string | undefined {
  const basePath = new URL(organization).pathname.replace(/\/+$/, '');
  if (!basePath) return pathname;
  if (pathname === basePath) return '/';
  return pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : undefined;
}

function readOrganization(): string {
  const environmentValue = process.env.NEXUS_AZURE_ORGANIZATION?.trim();
  if (environmentValue) return normalizeOrganization(environmentValue);
  let contents: string;
  try {
    contents = readFileSync(HUB_CONFIG_PATH, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'https://fstq.visualstudio.com';
    throw new Error(`Impossible de lire la configuration de Dragon Slayers Board (${HUB_CONFIG_PATH}).`, { cause: error });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents) as unknown;
  } catch (error) {
    throw new Error(`Le fichier de configuration de Dragon Slayers Board n’est pas un JSON valide (${HUB_CONFIG_PATH}).`, { cause: error });
  }
  try {
    return parseHubConfig(parsed);
  } catch (error) {
    throw new Error(`Configuration de Dragon Slayers Board invalide (${HUB_CONFIG_PATH}) : ${error instanceof Error ? error.message : String(error)}`);
  }
}

export const AZURE_ORGANIZATION = readOrganization();

export function getAzureReleaseOrganization(organization = AZURE_ORGANIZATION): string {
  const url = new URL(organization);
  const account = url.hostname.endsWith('.visualstudio.com')
    ? url.hostname.slice(0, -'.visualstudio.com'.length)
    : url.pathname.split('/').filter(Boolean)[0];
  if (!account) throw new Error('Impossible de déterminer l’organisation Azure DevOps pour l’API des releases.');
  return `https://vsrm.dev.azure.com/${account}`;
}
