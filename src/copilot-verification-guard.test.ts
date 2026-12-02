import { describe, expect, it } from 'vitest';
import type { PermissionRequest, PermissionRequestShell } from '@microsoft/copilot-sdk';
import { evaluateVerificationPermission } from './copilot-verification-guard.js';

const ROOT = 'C:\\Codezone\\Fond';

function shell(overrides: Partial<PermissionRequestShell> & { fullCommandText: string }): PermissionRequestShell {
  const identifier = overrides.fullCommandText.trim().split(/\s+/)[0]!;
  return {
    kind: 'shell',
    canOfferSessionApproval: false,
    hasWriteFileRedirection: false,
    intention: 'Test',
    possiblePaths: [],
    possibleUrls: [],
    commands: [{ identifier, readOnly: true }],
    ...overrides,
  };
}

describe('evaluateVerificationPermission', () => {
  it('autorise az en lecture sur un secret, sans exposer sa valeur', () => {
    const request = shell({ fullCommandText: 'az keyvault secret show --vault-name demo --name demo-secret --query "{name:name}"' });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it('autorise curl en GET vers une API interne', () => {
    const request = shell({ fullCommandText: 'curl -s https://api.interne.invalid/v1/ti/solutions/x' });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it('autorise curl -X POST uniquement pour obtenir un jeton d’authentification', () => {
    const auth = shell({ fullCommandText: 'curl -s -X POST https://api.invalid/v1/securite/authentification/authentifier' });
    expect(evaluateVerificationPermission(auth, ROOT)).toEqual({ kind: 'approve-once' });
    const other = shell({ fullCommandText: 'curl -s -X POST https://api.invalid/v1/comptes' });
    expect(evaluateVerificationPermission(other, ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('autorise la lecture d’un fichier sous la racine de travail', () => {
    const request = shell({ fullCommandText: `cat ${ROOT}\\un-depot\\Controllers\\XController.cs`, possiblePaths: [`${ROOT}\\un-depot\\Controllers\\XController.cs`] });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it.each(['write', 'read', 'mcp', 'url', 'memory', 'custom-tool', 'hook', 'workflow'] as const)(
    'refuse toute opération autre que shell (%s)',
    (kind) => {
      const request = { kind, intention: 'x', path: 'x', fileName: 'x', toolName: 'x' } as unknown as PermissionRequest;
      expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
    },
  );

  it('refuse une redirection d’écriture', () => {
    const request = shell({ fullCommandText: 'echo test > out.txt', hasWriteFileRedirection: true });
    expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('refuse une commande hors de la liste autorisée (ex. node, powershell, rm)', () => {
    for (const command of ['node script.js', 'powershell -c "x"', 'rm -rf /', 'bash -c "x"']) {
      const request = shell({ fullCommandText: command });
      expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
    }
  });

  it('refuse une commande signalée à effet de bord par le runtime même si l’identifiant est permis', () => {
    const request = shell({ fullCommandText: 'az keyvault secret set --vault-name demo --name x --value y', commands: [{ identifier: 'az', readOnly: false }] });
    expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('refuse un verbe Azure CLI mutateur même si le runtime ne l’a pas marqué readOnly:false', () => {
    const request = shell({ fullCommandText: 'az keyvault secret set --vault-name demo --name x --value y' });
    expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('refuse la lecture d’un chemin absolu hors de la racine autorisée', () => {
    const request = shell({ fullCommandText: 'cat C:\\Users\\demo\\.ssh\\id_rsa', possiblePaths: ['C:\\Users\\demo\\.ssh\\id_rsa'] });
    expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('ne bloque pas un chemin relatif (confiné par le répertoire de travail)', () => {
    const request = shell({ fullCommandText: 'cat package.json', possiblePaths: ['package.json'] });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });
});
