import type { PermissionRequest, PermissionRequestResult } from '@microsoft/copilot-sdk';

// Liste fermee : seules des commandes de lecture/inspection, jamais un interpreteur
// (node/python/powershell -c/sh -c) qui permettrait de contourner les verifications
// ci-dessous en construisant un appel reseau ou une ecriture a l'interieur du script.
const ALLOWED_COMMANDS = new Set([
  'az', 'curl', 'cat', 'type', 'grep', 'findstr', 'find', 'ls', 'dir',
  'head', 'tail', 'wc', 'base64', 'cut', 'jq', 'echo', 'printf', 'tr', 'sort', 'uniq', 'pwd', 'which',
]);

const MUTATING_AZ_VERB = /\b(create|delete|set|update|remove|purge|restore|import|assign|grant|rotate|push|upload|deploy)\b/i;
const CURL_MUTATING_METHOD = /-X\s*["']?(POST|PUT|PATCH|DELETE)\b/i;
// Seule exception a l'interdiction d'ecriture : obtenir un jeton applicatif
// (authentification), jamais une mutation de donnees metier.
const AUTH_ENDPOINT_HINT = /authentifier|authentication/i;

function reject(feedback: string): PermissionRequestResult {
  return { kind: 'reject', feedback };
}

function isAbsolutePath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('/') || path.startsWith('\\');
}

/**
 * Autorise uniquement des commandes shell en lecture, limitees a az/curl et a
 * l'inspection de fichiers sous `allowedReadRoot` (le dossier partage des depots
 * Fond). Toute autre operation (write/read-tool/mcp/url/...), toute commande hors
 * de la liste, tout verbe Azure CLI ou HTTP potentiellement mutateur, et toute
 * lecture hors de la racine autorisee sont refuses. Defense en profondeur derriere
 * les regles du skill verification-active : ce garde ne comprend pas l'intention,
 * seulement la forme de la commande.
 */
export function evaluateVerificationPermission(request: PermissionRequest, allowedReadRoot: string): PermissionRequestResult {
  if (request.kind !== 'shell') {
    return reject(`La vérification active n’a accès qu’à des commandes shell en lecture ; opération "${request.kind}" refusée.`);
  }
  if (request.hasWriteFileRedirection) {
    return reject('Redirection d’écriture refusée : la vérification active est strictement en lecture.');
  }
  const blockedCommand = request.commands.find((command) => !ALLOWED_COMMANDS.has(command.identifier.toLowerCase()));
  if (blockedCommand) {
    return reject(`Commande "${blockedCommand.identifier}" non autorisée en vérification active (liste limitée à az/curl et à l’inspection de fichiers).`);
  }
  const mutatingCommand = request.commands.find((command) => !command.readOnly);
  if (mutatingCommand) {
    return reject(`Commande "${mutatingCommand.identifier}" signalée à effet de bord par le runtime : refusée en vérification active.`);
  }
  if (MUTATING_AZ_VERB.test(request.fullCommandText) && request.commands.some((command) => command.identifier.toLowerCase() === 'az')) {
    return reject('Verbe Azure CLI potentiellement mutateur (create/delete/set/update/…) détecté : refusé en vérification active.');
  }
  if (CURL_MUTATING_METHOD.test(request.fullCommandText) && !AUTH_ENDPOINT_HINT.test(request.fullCommandText)) {
    return reject('curl avec une méthode d’écriture (POST/PUT/PATCH/DELETE) refusé, sauf pour obtenir un jeton d’authentification.');
  }
  const normalizedRoot = allowedReadRoot.toLowerCase();
  const pathOutsideRoot = request.possiblePaths.find((path) => isAbsolutePath(path) && !path.toLowerCase().startsWith(normalizedRoot));
  if (pathOutsideRoot) {
    return reject(`Chemin "${pathOutsideRoot}" hors du dossier de travail autorisé (${allowedReadRoot}) : lecture refusée.`);
  }
  return { kind: 'approve-once' };
}
