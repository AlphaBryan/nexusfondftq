import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

function findHubRepoRoot(startDir: string): string {
  let dir = startDir;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'hub.actions.yaml'))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  throw new Error(`hub.actions.yaml introuvable en remontant depuis ${startDir}`);
}

// Marche que ce module tourne depuis src/ (dev, tsx) ou dist/src/ (build),
// sans dependre d'une profondeur de dossier figee.
export const HUB_REPO_ROOT = findHubRepoRoot(dirname(fileURLToPath(import.meta.url)));
export const ACTIONS_FILE_PATH = join(HUB_REPO_ROOT, 'hub.actions.yaml');
export const PUBLIC_DIR = join(HUB_REPO_ROOT, 'public');

// Le hub vit lui-meme comme un depot parmi la centaine clones sous ce dossier
// partage ; la verification active en a besoin pour lire le vrai code source
// des microservices voisins (cf. skills/verification-active).
export const FOND_WORKSPACE_ROOT = dirname(HUB_REPO_ROOT);
