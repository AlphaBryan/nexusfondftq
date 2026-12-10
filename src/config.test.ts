import { describe, expect, it } from 'vitest';
import { getAzureReleaseOrganization, parseHubConfig, stripAzureOrganizationPath } from './config.js';

describe('configuration du hub', () => {
  it('valide une URL d’organisation sans accepter les identifiants ni des options URL', () => {
    expect(parseHubConfig({ azureOrganization: 'https://dev.azure.com/fonds-ftq/' }))
      .toBe('https://dev.azure.com/fonds-ftq');
    expect(parseHubConfig({ azureOrganization: 'https://fonds-ftq.visualstudio.com' }))
      .toBe('https://fonds-ftq.visualstudio.com');
    expect(parseHubConfig({ azureOrganization: 'https://DEV.AZURE.COM/fonds-ftq/' }))
      .toBe('https://dev.azure.com/fonds-ftq');
    expect(() => parseHubConfig({ azureOrganization: 'http://dev.azure.com/fonds-ftq' })).toThrow(/HTTPS/);
    expect(() => parseHubConfig({ azureOrganization: 'https://dev.azure.com/fonds-ftq?token=secret' })).toThrow(/HTTPS/);
    expect(() => parseHubConfig({ azureOrganization: 'https://evil.example/fonds-ftq' })).toThrow(/HTTPS/);
    expect(() => parseHubConfig({ azureOrganization: 'https://dev.azure.com/fonds-ftq', token: 'secret' }))
      .toThrow(/aucun autre champ/);
  });

  it('dérive le point de terminaison des releases de l’organisation configurée', () => {
    expect(getAzureReleaseOrganization('https://dev.azure.com/fonds-ftq'))
      .toBe('https://vsrm.dev.azure.com/fonds-ftq');
  });

  it('retire uniquement le préfixe de chemin de l’organisation configurée', () => {
    expect(stripAzureOrganizationPath('/fonds-ftq/Code/_git/repo', 'https://dev.azure.com/fonds-ftq'))
      .toBe('/Code/_git/repo');
    expect(stripAzureOrganizationPath('/autre-org/Code/_git/repo', 'https://dev.azure.com/fonds-ftq'))
      .toBeUndefined();
    expect(stripAzureOrganizationPath('/Code/_git/repo', 'https://fonds-ftq.visualstudio.com'))
      .toBe('/Code/_git/repo');
  });
});
