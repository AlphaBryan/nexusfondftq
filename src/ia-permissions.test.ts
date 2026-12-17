import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('IA Permissions UI', () => {
  it('devrait avoir les styles CSS pour la table des permissions', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier la présence des classes CSS principales
    expect(styleFile).toContain('permissions-table-wrapper');
    expect(styleFile).toContain('permission-status-button');
    expect(styleFile).toContain('permission-modal');
    expect(styleFile).toContain('permission-status-option');
    expect(styleFile).toContain('permission-label');
    expect(styleFile).toContain('permission-description');
  });

  it('devrait avoir un layout de grid pour la table (3 colonnes : permission, statut, date)', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier que le grid a 3 colonnes : 2fr 1fr 1fr
    expect(styleFile).toContain('grid-template-columns: 2fr 1fr 1fr');
  });

  it('devrait avoir des media queries pour le responsive', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier la présence des media queries
    expect(styleFile).toContain('@media (max-width: 1000px)');
    expect(styleFile).toContain('@media (max-width: 640px)');
  });

  it('devrait avoir des styles visuels corrects pour les statuts', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier les classes de statut
    expect(styleFile).toContain('.permission-status-button.status-granted');
    expect(styleFile).toContain('.permission-status-button.status-denied');
    expect(styleFile).toContain('.permission-status-button.status-requested');
    
    // Vérifier les couleurs (vert, rouge, ambre)
    expect(styleFile).toContain('#10b981'); // granted (vert)
    expect(styleFile).toContain('#ef4444'); // denied (rouge)
    expect(styleFile).toContain('#f59e0b'); // requested (ambre)
  });

  it('devrait avoir des descriptions techniques pour les permissions', () => {
    const appJsFile = readFileSync(join(process.cwd(), 'public', 'app.js'), 'utf-8');

    // Vérifier la structure HTML avec les descriptions
    const descriptions = [
      "Accès en lecture aux fichiers et répertoires du projet pour l'analyse",
      "Consulter l'historique, les branches et effectuer des opérations Git",
      "Faire des appels à l'API de Copilot pour les suggestions de code",
      "Lancer des scripts et commandes dans l'environnement système",
      "Accès aux fichiers d'environnement et tokens sensibles",
      "Éditer les fichiers de configuration pipelines",
      "Se connecter et interroger les bases de données du projet",
      "Créer et pousser des branches, ouvrir des pull requests"
    ];

    for (const desc of descriptions) {
      expect(appJsFile).toContain(desc);
    }
  });

  it('devrait avoir une modal de sélection de permission', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier la présence des styles de modal
    expect(styleFile).toContain('.permission-modal');
    expect(styleFile).toContain('.permission-status-group');
    expect(styleFile).toContain('.permission-status-option');
    expect(styleFile).toContain('.button-close');
    
    // Vérifier le backdrop (pseudo-élément ::backdrop)
    expect(styleFile).toContain('::backdrop');
  });

  it('devrait avoir des boutons status correctement stylisés', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier que les boutons ont le bon style (icônes SVG, sans texte)
    expect(styleFile).toContain('.permission-status-button');
    expect(styleFile).toContain('width: 32px');
    expect(styleFile).toContain('height: 32px');
  });

  it('devrait avoir un layout spécifique pour mobile (stack des colonnes)', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier que sur mobile, les colonnes s'empilent
    expect(styleFile).toContain('@media (max-width: 640px)');
    
    // Vérifier que la ligne de header est cachée sur mobile
    expect(styleFile).toContain('.table-header');
    expect(styleFile).toContain('display: none');
  });

  it('devrait avoir les bonnes descriptions techniques au survol', () => {
    const styleFile = readFileSync(join(process.cwd(), 'public', 'style.css'), 'utf-8');

    // Vérifier que les options de statut ont des descriptions
    expect(styleFile).toContain('.option-label');
    expect(styleFile).toContain('.option-desc');
  });
});

