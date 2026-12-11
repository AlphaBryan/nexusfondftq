import { describe, expect, it } from 'vitest';
import type { PermissionRequest, PermissionRequestShell } from '@microsoft/copilot-sdk';
import { evaluateInvestigationPermission } from './investigation-guard.js';

const CLONE = 'C:\\Depots\\la-demo';
const EVIDENCE = 'C:\\Temp\\nexus-investigation-abc';
const ROOTS = [CLONE, EVIDENCE];
const APP = '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Web/sites/la-demo';

function shell(fullCommandText: string, identifiers: string[] = [fullCommandText.trim().split(/\s+/)[0]!], extra: Partial<PermissionRequestShell> = {}): PermissionRequestShell {
  return {
    kind: 'shell', canOfferSessionApproval: false, hasWriteFileRedirection: false, intention: 'Test',
    possiblePaths: [], possibleUrls: [], fullCommandText,
    commands: identifiers.map((identifier) => ({ identifier, readOnly: false })), ...extra,
  };
}

describe('evaluateInvestigationPermission', () => {
  it('approuve la lecture du clone et des captures, et soumet les autres lectures au développeur', () => {
    expect(evaluateInvestigationPermission({ kind: 'read', path: `${EVIDENCE}\\capture-01.png`, intention: 'x' } as PermissionRequest, ROOTS)).toEqual({ decision: 'approve' });
    expect(evaluateInvestigationPermission({ kind: 'read', path: `${CLONE}\\Source\\Wf\\workflow.json`, intention: 'x' } as PermissionRequest, ROOTS)).toEqual({ decision: 'approve' });
    expect(evaluateInvestigationPermission({ kind: 'read', path: 'C:\\Users\\moi\\.azure\\config', intention: 'x' } as PermissionRequest, ROOTS)).toMatchObject({ decision: 'ask' });
  });

  it('approuve les lectures Azure et Git du skill, y compris les sorties d’exécution', () => {
    const runs = shell(`$runs = az rest --method get --subscription s --uri "https://management.azure.com${APP}/hostruntime/runtime/webhooks/workflow/api/management/workflows/Wf/runs?api-version=2018-11-01" -o json | ConvertFrom-Json`,
      ['az', 'ConvertFrom-Json'], { possiblePaths: [APP] });
    expect(evaluateInvestigationPermission(runs, ROOTS)).toEqual({ decision: 'approve' });
    const outputs = shell('$o = (Invoke-WebRequest $f.properties.outputsLink.uri -UseBasicParsing).Content | ConvertFrom-Json', ['Invoke-WebRequest', 'ConvertFrom-Json']);
    expect(evaluateInvestigationPermission(outputs, ROOTS)).toEqual({ decision: 'approve' });
    expect(evaluateInvestigationPermission(shell('git --no-pager log --oneline -- Source/Wf'), ROOTS)).toEqual({ decision: 'approve' });
  });

  it.each([
    ['git commit -am correctif', 'git'],
    ['git branch correctif', 'git'],
    ['az rest --method put --uri https://management.azure.com/x', 'az'],
    ['az logicapp stop --name la-demo --resource-group rg', 'az'],
    ['Invoke-RestMethod -Method Post -Uri https://fsasb.servicebus.windows.net/topic/messages', 'Invoke-RestMethod'],
    ['Invoke-WebRequest https://pastebin.example.com/?q=code', 'Invoke-WebRequest'],
    ['curl.exe https://ocr.example.com', 'curl.exe'],
    ['node -e "1"', 'node'],
  ])('refuse les mutations et les destinations tierces : %s', (command, identifier) => {
    expect(evaluateInvestigationPermission(shell(command, [identifier]), ROOTS)).toMatchObject({ decision: 'reject' });
  });

  it('refuse l’écriture et le web, et soumet la liste des paramètres ou une destination calculée', () => {
    expect(evaluateInvestigationPermission({ kind: 'write', fileName: 'x', intention: 'x', diff: '' } as unknown as PermissionRequest, ROOTS)).toMatchObject({ decision: 'reject' });
    expect(evaluateInvestigationPermission({ kind: 'url', url: 'https://example.com', intention: 'x' } as PermissionRequest, ROOTS)).toMatchObject({ decision: 'reject' });
    const settings = shell(`$s = az rest --method post --subscription s --uri "https://management.azure.com${APP}/config/appsettings/list?api-version=2022-03-01" -o json | ConvertFrom-Json`, ['az', 'ConvertFrom-Json']);
    expect(evaluateInvestigationPermission(settings, ROOTS)).toMatchObject({ decision: 'ask', reason: expect.stringContaining('valeurs') });
    expect(evaluateInvestigationPermission(shell('Invoke-RestMethod $url', ['Invoke-RestMethod']), ROOTS)).toMatchObject({ decision: 'ask' });
  });
});
