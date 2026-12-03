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

  it('autorise az et curl.exe même si le runtime les marque readOnly:false (comportement réel du runtime)', () => {
    const az = shell({ fullCommandText: 'az account show --query user.name -o tsv', commands: [{ identifier: 'az', readOnly: false }], possiblePaths: ['account', 'show', 'user.name', 'tsv'] });
    expect(evaluateVerificationPermission(az, ROOT)).toEqual({ kind: 'approve-once' });
    const curl = shell({ fullCommandText: 'curl.exe -s -o NUL -w "%{http_code}" https://api-ti.fondsdev.com', commands: [{ identifier: 'curl.exe', readOnly: false }], possiblePaths: ['curl.exe', 'NUL'] });
    expect(evaluateVerificationPermission(curl, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it('autorise les cmdlets PowerShell de lecture sous la racine', () => {
    const request = shell({
      fullCommandText: `Get-ChildItem -Recurse "${ROOT}\\un-depot" -Filter *.json | Select-String motDePasse | Select-Object -First 5`,
      commands: [{ identifier: 'Get-ChildItem', readOnly: true }, { identifier: 'Select-String', readOnly: true }, { identifier: 'Select-Object', readOnly: true }],
      possiblePaths: [`${ROOT}\\un-depot`],
    });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it('approuve view/grep/glob sous la racine et refuse hors racine', () => {
    const inside = { kind: 'read', intention: 'x', path: `${ROOT}\\un-depot\\README.md` } as unknown as PermissionRequest;
    expect(evaluateVerificationPermission(inside, ROOT)).toEqual({ kind: 'approve-once' });
    for (const path of ['C:\\Users\\demo\\.ssh\\id_rsa', `${ROOT}\\..\\secret.txt`, 'C:\\Codezone\\Fondation\\x']) {
      const outside = { kind: 'read', intention: 'x', path } as unknown as PermissionRequest;
      expect(evaluateVerificationPermission(outside, ROOT)).toMatchObject({ kind: 'reject' });
    }
  });

  it.each([
    'curl.exe -s https://api.invalid/v1/comptes -d "{}"',
    'curl.exe -s --data-raw x https://api.invalid/v1/comptes',
    'curl.exe -s -o C:\\Temp\\x.json https://api.invalid/v1/comptes',
    'Invoke-RestMethod -Method Post -Uri https://api.invalid/v1/comptes',
    'Invoke-WebRequest -Uri https://api.invalid/x -OutFile x.bin',
    'Get-ChildItem | ForEach-Object { Remove-Item $_ }',
    'az rest --method put --url https://management.azure.com/x',
    'az login',
    'az keyvault secret show --vault-name demo --name demo-secret',
    'az keyvault secret show --vault-name demo --name demo-secret --query value -o tsv',
    'curl.exe -s -X POST https://api.invalid/v1/ti/securite/authentification/authentifier -d "{}"; curl.exe -s -X POST https://api.invalid/v1/comptes',
    '$f=[IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($f, "x"); curl.exe -s https://api.invalid/x',
    '[System.Diagnostics.Process]::Start("calc"); curl.exe -s https://api.invalid/x',
  ])('refuse une écriture ou une fuite déguisée : %s', (fullCommandText) => {
    const identifier = fullCommandText.split(/\s+/)[0]!;
    const commands = [{ identifier, readOnly: false }, ...(fullCommandText.includes('ForEach-Object') ? [{ identifier: 'ForEach-Object', readOnly: true }] : [])];
    expect(evaluateVerificationPermission(shell({ fullCommandText, commands }), ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('autorise le POST de lecture rechercheAlias (M-Files) et le décodage base64 d’un JWT', () => {
    const alias = shell({
      fullCommandText: 'curl.exe -s -X POST -H "Authorization: Bearer $t" -d $req "https://api-ti.fondsdev.com/v1/ti/solutions/gestionelectroniquedocuments/structures/rechercheAlias"',
      commands: [{ identifier: 'curl.exe', readOnly: false }],
    });
    expect(evaluateVerificationPermission(alias, ROOT)).toEqual({ kind: 'approve-once' });
    const jwt = shell({ fullCommandText: '[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p)) | ConvertFrom-Json', commands: [{ identifier: 'ConvertFrom-Json', readOnly: true }] });
    expect(evaluateVerificationPermission(jwt, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it('autorise la valeur d’un secret seulement stockée dans une variable pour obtenir un jeton', () => {
    const fullCommandText = '$p = az keyvault secret show --vault-name demo --name UserApplicationPassword --query value -o tsv; curl.exe -s -X POST https://api-ti.fondsdev.com/v1/ti/securite/authentification/authentifier -H "Content-Type: application/json" -d "{}"';
    const request = shell({ fullCommandText, commands: [{ identifier: 'az', readOnly: false }, { identifier: 'curl.exe', readOnly: false }] });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it.each(['write', 'mcp', 'url', 'memory', 'custom-tool', 'hook', 'workflow'] as const)(
    'refuse toute opération autre que shell ou lecture (%s)',
    (kind) => {
      const request = { kind, intention: 'x', path: 'x', fileName: 'x', toolName: 'x' } as unknown as PermissionRequest;
      expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
    },
  );

  it('refuse une redirection d’écriture', () => {
    const request = shell({ fullCommandText: 'echo test > out.txt', hasWriteFileRedirection: true });
    expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
    const mixed = shell({ fullCommandText: 'az account show 2>$null; echo x >> C:\\Temp\\x.txt', hasWriteFileRedirection: true });
    expect(evaluateVerificationPermission(mixed, ROOT)).toMatchObject({ kind: 'reject' });
  });

  it('autorise les redirections vers $null/NUL qui n’écrivent aucun fichier', () => {
    const request = shell({ fullCommandText: 'az account show 2>$null; Get-ChildItem x 2>&1 > NUL', hasWriteFileRedirection: true, commands: [{ identifier: 'az', readOnly: false }, { identifier: 'Get-ChildItem', readOnly: true }] });
    expect(evaluateVerificationPermission(request, ROOT)).toEqual({ kind: 'approve-once' });
  });

  it('refuse une commande hors de la liste autorisée (ex. node, powershell, rm)', () => {
    for (const command of ['node script.js', 'powershell -c "x"', 'rm -rf /', 'bash -c "x"']) {
      const request = shell({ fullCommandText: command });
      expect(evaluateVerificationPermission(request, ROOT)).toMatchObject({ kind: 'reject' });
    }
  });

  it('refuse une commande d’écriture même si l’identifiant est permis', () => {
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
