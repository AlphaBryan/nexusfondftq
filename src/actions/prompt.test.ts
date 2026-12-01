import { describe, expect, it } from 'vitest';
import { renderPrompt } from './prompt.js';

describe('renderPrompt', () => {
  it('remplace les placeholders connus', () => {
    const result = renderPrompt('Ticket {{ticket}} branche {{branch}}', { ticket: 'NEXUS-1', branch: 'main' });
    expect(result).toBe('Ticket NEXUS-1 branche main');
  });

  it('remplace par une chaine vide les placeholders sans valeur', () => {
    const result = renderPrompt('Contexte: {{context}}', {});
    expect(result).toBe('Contexte: ');
  });

  it('laisse le texte sans placeholder intact', () => {
    expect(renderPrompt('rien a remplacer', {})).toBe('rien a remplacer');
  });
});
