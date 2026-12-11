import { isAbsolute, relative, resolve, win32 } from 'node:path';
import type { PermissionRequest, PermissionRequestResult } from '@microsoft/copilot-sdk';

// Liste fermee : seules des commandes de lecture/inspection, jamais un interpreteur
// (node/python/powershell -c/sh -c/Invoke-Expression) qui permettrait de contourner
// les verifications ci-dessous en construisant un appel reseau ou une ecriture a
// l'interieur du script. Le runtime n'est pas une source fiable ici : il marque
// `az` et `curl.exe` readOnly:false par defaut, d'ou cette liste explicite.
const ALLOWED_COMMANDS = new Set([
  'az', 'curl', 'cat', 'type', 'grep', 'findstr', 'find', 'ls', 'dir',
  'head', 'tail', 'wc', 'base64', 'cut', 'jq', 'echo', 'printf', 'tr', 'sort', 'uniq', 'pwd', 'which',
  // Cmdlets PowerShell (shell integre de Copilot sous Windows) et leurs alias de lecture.
  'get-childitem', 'gci', 'get-content', 'gc', 'get-item', 'gi', 'test-path', 'resolve-path', 'split-path', 'join-path',
  'get-location', 'select-string', 'sls', 'select-object', 'select', 'where-object', 'where', '?', 'foreach-object',
  'foreach', '%', 'sort-object', 'group-object', 'measure-object', 'measure', 'format-list', 'fl', 'format-table', 'ft',
  'out-string', 'convertfrom-json', 'convertto-json', 'write-output', 'write-host', 'get-command', 'get-date',
  'invoke-restmethod', 'irm', 'invoke-webrequest', 'iwr',
]);
const AZ_COMMANDS = new Set(['az']);
const CURL_COMMANDS = new Set(['curl']);
const POWERSHELL_HTTP_COMMANDS = new Set(['invoke-restmethod', 'irm', 'invoke-webrequest', 'iwr']);

const MUTATING_AZ_VERB = /\b(create|delete|set|update|remove|purge|restore|import|assign|grant|rotate|push|upload|download|deploy|login|logout|clear|start|stop|restart|invoke)\b/i;
const AZ_REST_WRITE = /\baz\s+rest\b[^|;]*--method\s+["']?(post|put|patch|delete)\b/i;
const CURL_WRITE = /(?:-X|--request)\s*["']?(POST|PUT|PATCH|DELETE)\b|\s(?:-d|--data(?:-\w+)?|--json|-F|--form|-T|--upload-file)(?:\s|=|["'])/i;
const CURL_FILE_OUTPUT = /\s(?:-O\b|--remote-name\b|(?:-o|--output)\s+["']?(?!(?:NUL|nul|\/dev\/null)["']?(?:\s|$))\S)/;
const POWERSHELL_HTTP_WRITE = /-Method\s+["']?(Post|Put|Patch|Delete)\b/i;
const POWERSHELL_FILE_OUTPUT = /-OutFile\b/i;
// Un interpreteur ou une cmdlet a effet de bord cache dans un bloc de script
// (ForEach-Object { Remove-Item ... }) ne remonte pas toujours dans `commands`.
const POWERSHELL_MUTATION = /(?:^|[\s;|({&])(?:Remove|Set|New|Add|Clear|Move|Copy|Rename|Start|Stop|Restart|Export|Install|Uninstall|Update|Register|Unregister|Enable|Disable|Save|Out|Tee|Invoke-Expression|Invoke-Command|Invoke-Item)-(?!String\b)\w+|\biex\b/i;
// Seule exception a l'interdiction d'ecriture : obtenir un jeton applicatif
// (authentification), jamais une mutation de donnees metier.
const AUTH_ENDPOINT = /\/securite\/authentification\/authentifier\b/i;
// Requetes de lecture exposees en POST (corps = criteres de recherche), exigees
// par la section 5 du skill : la resolution d'alias M-Files ne modifie rien.
const READ_ONLY_POST_ENDPOINT = /\/gestionelectroniquedocuments\/structures\/rechercheAlias\b/i;
// Appels .NET directs depuis PowerShell : ecriture de fichier, processus ou
// client reseau qui echapperaient a l'analyse des commandes.
const DOTNET_SIDE_EFFECT = /\[\s*(?:System\.)?(?:IO\.(?:File|Directory|FileInfo|DirectoryInfo|StreamWriter)|IO\.Path\s*\]\s*::\s*GetTempFileName|Diagnostics\.Process|Net\.(?:WebClient|Http\.HttpClient|Sockets\.\w+)|Activator|Reflection\.\w+)\b/i;
const KEYVAULT_SECRET_SHOW = /\baz\s+keyvault\s+secret\s+show\b/i;
// La valeur d'un secret ne peut etre lue que pour etre stockee dans une variable
// et reutilisee dans la meme commande (jeton), jamais affichee dans la sortie.
const KEYVAULT_VALUE_INTO_VARIABLE = /\$\w+\s*=\s*\(?\s*az\s+keyvault\s+secret\s+show\b/i;

function reject(feedback: string): PermissionRequestResult {
  return { kind: 'reject', feedback };
}

function commandName(identifier: string): string {
  return identifier.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/, '');
}

function isInside(root: string, path: string): boolean {
  const pathApi = /^[a-zA-Z]:[\\/]/.test(root) ? win32 : { resolve, relative, isAbsolute };
  const target = pathApi.resolve(root, path);
  const rel = pathApi.relative(pathApi.resolve(root), target);
  return rel === '' || (!rel.startsWith('..') && !pathApi.isAbsolute(rel));
}

function readsSecretValue(command: string): boolean {
  return KEYVAULT_SECRET_SHOW.test(command)
    && (!/--query\b/i.test(command) || /--query\s+["']?[^"'\s]*\bvalue\b/i.test(command));
}

/**
 * Autorise uniquement des operations en lecture : commandes shell limitees a
 * az/curl/inspection de fichiers (bash ou PowerShell) et lectures `view/grep/glob`
 * sous `allowedReadRoot` (le dossier partage des depots Fond). Toute autre
 * operation, toute commande hors de la liste, tout verbe Azure CLI ou HTTP
 * potentiellement mutateur, toute sortie fichier et toute lecture hors de la
 * racine autorisee sont refuses. Defense en profondeur derriere les regles du
 * skill verification-active : ce garde ne comprend pas l'intention, seulement la
 * forme de la commande.
 */
export function evaluateVerificationPermission(request: PermissionRequest, allowedReadRoots: string | readonly string[]): PermissionRequestResult {
  const roots = typeof allowedReadRoots === 'string' ? [allowedReadRoots] : allowedReadRoots;
  const allowedReadRoot = roots.join(', ');
  const inside = (path: string) => roots.some((root) => isInside(root, path));
  if (request.kind === 'read') {
    return inside(request.path)
      ? { kind: 'approve-once' }
      : reject(`Chemin "${request.path}" hors du dossier de travail autorisé (${allowedReadRoot}) : lecture refusée.`);
  }
  if (request.kind !== 'shell') {
    return reject(`La vérification active n’a accès qu’à la lecture de fichiers et à des commandes shell en lecture ; opération "${request.kind}" refusée.`);
  }
  const text = request.fullCommandText;
  // `2>$null`, `2>&1` ou `> NUL` n'écrivent aucun fichier : seule une autre redirection est refusée.
  if (request.hasWriteFileRedirection && text.replace(/[*\d]?>>?\s*(?:\$null|NUL\b|&\d)/gi, '').includes('>')) {
    return reject('Redirection d’écriture refusée : la vérification active est strictement en lecture.');
  }
  const names = request.commands.map((command) => commandName(command.identifier));
  const blocked = request.commands.find((command) => !ALLOWED_COMMANDS.has(commandName(command.identifier)));
  if (blocked) {
    return reject(`Commande "${blocked.identifier}" non autorisée en vérification active (liste limitée à az/curl et à l’inspection de fichiers).`);
  }
  if (POWERSHELL_MUTATION.test(text)) {
    return reject('Cmdlet PowerShell à effet de bord (Remove-/Set-/New-/Out-/Invoke-Expression…) détectée : refusée en vérification active.');
  }
  if (DOTNET_SIDE_EFFECT.test(text)) {
    return reject('Appel .NET à effet de bord ([IO.File], fichier temporaire, processus, client réseau…) refusé : passe le corps directement à curl.exe -d, sans fichier.');
  }
  if (names.some((name) => AZ_COMMANDS.has(name))) {
    if (AZ_REST_WRITE.test(text)) return reject('az rest avec une méthode d’écriture refusé en vérification active.');
    const withoutQueries = text.replace(/--query\s+("[^"]*"|'[^']*'|\S+)/gi, '');
    if (MUTATING_AZ_VERB.test(withoutQueries)) {
      return reject('Verbe Azure CLI potentiellement mutateur (create/delete/set/update/login…) détecté : refusé en vérification active.');
    }
    if (readsSecretValue(text) && !KEYVAULT_VALUE_INTO_VARIABLE.test(text)) {
      return reject('Lecture de la valeur d’un secret refusée : interroge seulement ses métadonnées (--query "{name:name,enabled:attributes.enabled}"), ou stocke la valeur dans une variable PowerShell réutilisée dans la même commande sans jamais l’afficher.');
    }
  }
  if (names.some((name) => CURL_COMMANDS.has(name))) {
    const curlCalls = text.split(/(?=\bcurl(?:\.exe)?\b)/i).filter((segment) => /^curl(?:\.exe)?\b/i.test(segment));
    if (curlCalls.some((call) => CURL_WRITE.test(call) && !AUTH_ENDPOINT.test(call) && !READ_ONLY_POST_ENDPOINT.test(call))) {
      return reject('curl avec une écriture (POST/PUT/PATCH/DELETE, -d, --data, -F…) refusé, sauf pour obtenir un jeton d’authentification ou résoudre des alias M-Files (rechercheAlias).');
    }
    if (curlCalls.some((call) => CURL_FILE_OUTPUT.test(call))) return reject('curl vers un fichier (-o/-O) refusé : utilise -o NUL ou la sortie standard.');
  }
  if (names.some((name) => POWERSHELL_HTTP_COMMANDS.has(name))) {
    const httpCalls = text.split(/(?=\b(?:Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b)/i);
    if (httpCalls.some((call) => POWERSHELL_HTTP_WRITE.test(call) && !AUTH_ENDPOINT.test(call) && !READ_ONLY_POST_ENDPOINT.test(call))) {
      return reject('Invoke-RestMethod/Invoke-WebRequest avec une méthode d’écriture refusé, sauf pour obtenir un jeton d’authentification ou résoudre des alias M-Files (rechercheAlias).');
    }
    if (POWERSHELL_FILE_OUTPUT.test(text)) return reject('Invoke-WebRequest -OutFile refusé : la vérification active n’écrit aucun fichier.');
  }
  const pathOutsideRoot = request.possiblePaths.find((path) => !/^(NUL|\/dev\/null)$/i.test(path) && !inside(path));
  if (pathOutsideRoot) {
    return reject(`Chemin "${pathOutsideRoot}" hors du dossier de travail autorisé (${allowedReadRoot}) : lecture refusée.`);
  }
  return { kind: 'approve-once' };
}
