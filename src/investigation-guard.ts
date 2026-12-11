import type { PermissionRequest } from '@microsoft/copilot-sdk';
import { evaluateVerificationPermission } from './copilot-verification-guard.js';

export type InvestigationDecision =
  | { decision: 'approve' }
  | { decision: 'ask'; reason: string }
  | { decision: 'reject'; feedback: string };

// Destinations Microsoft utilisées par le skill : ARM, sorties d'exécution des
// Logic Apps (liens SAS) et Azure DevOps. Toute autre destination est un service
// tiers : l'investigation ne doit y transmettre aucune donnée.
const ALLOWED_HOSTS = [
  /^management\.azure\.com$/i,
  /(?:^|\.)logic\.azure\.com$/i,
  /\.azurewebsites\.net$/i,
  /^[a-z0-9-]+\.visualstudio\.com$/i,
  /^dev\.azure\.com$/i,
];
const READ_ONLY_GIT = new Set([
  'log', 'show', 'diff', 'blame', 'rev-parse', 'status', 'ls-files', 'ls-tree', 'grep', 'cat-file',
  'describe', 'shortlog', 'rev-list', 'remote', 'branch', 'tag', 'merge-base', 'name-rev', 'whatchanged',
]);
const GIT_CALL = /(?:^|[\s;|&(])git(?:\.exe)?((?:\s+--no-pager|\s+-C\s+(?:"[^"]*"|'[^']*'|\S+))*)\s+([a-z-]+)([^|;&\r\n]*)/gi;
const APP_SETTINGS_LIST = /\/config\/appsettings\/list\?/i;

function commandName(identifier: string): string {
  return identifier.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/, '');
}

function urls(text: string, possible: string[]): string[] {
  return [...new Set([...possible, ...(text.match(/https?:\/\/[^\s'"`)]+/gi) ?? [])])];
}

function allowedHost(value: string): boolean {
  let url: URL;
  try { url = new URL(value.replace(/[`$].*$/, '')); }
  catch { return false; }
  return url.protocol === 'https:' && !url.username && !url.password && ALLOWED_HOSTS.some((host) => host.test(url.hostname));
}

function gitProblem(text: string): string | null {
  for (const match of text.matchAll(GIT_CALL)) {
    const [, , subcommand, rest] = match;
    const name = subcommand!.toLowerCase();
    if (!READ_ONLY_GIT.has(name)) return `git ${name} n’est pas une lecture autorisée pendant l’investigation.`;
    if (/(?:^|\s)--output(?:=|\s)|(?:^|\s)--ext-diff\b|(?:^|\s)-c\s/i.test(rest ?? '')) return 'Options git d’écriture ou d’exécution externe refusées.';
    if (name === 'remote' && !/^\s*(?:-v\b|get-url\b|show\b|$)/i.test(rest ?? '')) return 'git remote limité à la consultation (-v, get-url, show).';
    if ((name === 'branch' || name === 'tag') && /(?:^|\s)(?:-[dDmMcCf]|--delete|--move|--copy|--force|--set-upstream|--unset-upstream|-u)\b/.test(rest ?? '')) {
      return `git ${name} limité à la consultation.`;
    }
    if ((name === 'branch' || name === 'tag') && /^\s*[^-\s]/.test(rest ?? '')) return `git ${name} sans option crée une référence : refusé.`;
  }
  return null;
}

/**
 * Politique de permission de l'investigation : lecture seule stricte. Les
 * lectures du clone et des preuves, les commandes de lecture (az, git, HTTP GET)
 * vers les services Microsoft autorisés sont approuvées automatiquement ; toute
 * écriture, mutation Azure, destination tierce ou outil non prévu est refusé.
 * Seule la liste des paramètres d'application (POST de lecture qui renvoie aussi
 * des valeurs) est soumise au développeur.
 */
export function evaluateInvestigationPermission(request: PermissionRequest, readRoots: readonly string[]): InvestigationDecision {
  if (request.kind === 'read') {
    const result = evaluateVerificationPermission(request, readRoots);
    return result.kind === 'approve-once' ? { decision: 'approve' }
      : { decision: 'ask', reason: `Lecture hors du clone et des preuves : ${request.path}` };
  }
  if (request.kind === 'write') return { decision: 'reject', feedback: 'L’investigation est en lecture seule : aucune modification de fichier.' };
  if (request.kind === 'url') return { decision: 'reject', feedback: 'Accès web refusé : aucune donnée ne doit être transmise à un service tiers.' };
  if (request.kind !== 'shell') return { decision: 'reject', feedback: `Opération "${request.kind}" refusée pendant l’investigation (lecture seule).` };
  const text = request.fullCommandText;
  const outside = urls(text, request.possibleUrls.map((entry) => entry.url)).find((url) => !allowedHost(url));
  if (outside) {
    return { decision: 'reject', feedback: `Destination ${outside} refusée : l’investigation ne contacte que Azure Resource Manager, les sorties Logic Apps et Azure DevOps, jamais un service tiers.` };
  }
  const git = request.commands.some((command) => commandName(command.identifier) === 'git');
  if (git) {
    const problem = gitProblem(text);
    if (problem) return { decision: 'reject', feedback: problem };
  }
  const appSettings = /\baz\s+rest\b/i.test(text) && APP_SETTINGS_LIST.test(text)
    && (text.match(/--method\s+["']?post\b/gi) ?? []).length === 1;
  const sanitized: PermissionRequest = {
    ...request,
    // Les identifiants ARM (/subscriptions/…) ne sont pas des chemins locaux.
    possiblePaths: request.possiblePaths.filter((path) => !/^\/(?:subscriptions|providers)\//i.test(path) && !/^https?:\/\//i.test(path)),
    commands: request.commands.filter((command) => commandName(command.identifier) !== 'git'),
    ...(appSettings ? { fullCommandText: text.replace(/--method\s+["']?post\b/gi, '--method get') } : {}),
  };
  const result = evaluateVerificationPermission(sanitized, readRoots);
  if (result.kind !== 'approve-once') {
    return { decision: 'reject', feedback: 'feedback' in result && result.feedback ? result.feedback : 'Commande refusée pendant l’investigation (lecture seule).' };
  }
  if (appSettings) {
    return { decision: 'ask', reason: 'Lecture des paramètres de la Logic App : Azure renvoie aussi les valeurs. Vérifie que la commande n’affiche que les noms et les références Key Vault.' };
  }
  const httpCalls = text.split(/(?=\b(?:Invoke-RestMethod|Invoke-WebRequest|irm|iwr|curl(?:\.exe)?)\b)/i)
    .filter((segment) => /^(?:Invoke-RestMethod|Invoke-WebRequest|irm|iwr|curl(?:\.exe)?)\b/i.test(segment));
  if (httpCalls.some((call) => !/https:\/\//i.test(call) && !/\.(?:outputs|inputs)Link\.uri\b/i.test(call))) {
    return { decision: 'ask', reason: 'Appel HTTP dont la destination est calculée : vérifie qu’elle reste chez Microsoft (Azure ou Azure DevOps).' };
  }
  return { decision: 'approve' };
}
