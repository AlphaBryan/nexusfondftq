import express from 'express';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { PUBLIC_DIR } from '../paths.js';
import { createApiRouter, type RouteDeps } from './routes.js';
import { attachWebSocketServer } from './websocket.js';
import { CopilotService } from '../copilot.js';
import { ImplementationService } from '../implementation.js';
import { AzurePortalConnection } from '../azure-portal.js';
import { RepositoryAssociations } from '../repository-associations.js';
import { isLocalHost } from './local-origin.js';

const require = createRequire(import.meta.url);

function vendorDir(packageJsonSubpath: string): string {
  return dirname(require.resolve(packageJsonSubpath));
}

export function createServer(deps: RouteDeps): Server {
  const copilot = deps.copilot ?? new CopilotService();
  const implementation = deps.implementation ?? new ImplementationService();
  const azurePortal = deps.azurePortal ?? new AzurePortalConnection();
  const repositories = deps.repositoryAssociations ?? new RepositoryAssociations((prompt, signal) => copilot.associateRepositories(prompt, signal));
  const app = express();
  app.use((req, res, next) => {
    if (!isLocalHost(req.get('host'))) {
      res.status(403).send('Accès local uniquement');
      return;
    }
    next();
  });
  app.use(express.json());
  app.use('/api', createApiRouter({ ...deps, copilot, implementation, azurePortal, repositoryAssociations: repositories }));

  // Assets navigateur de xterm.js servis depuis node_modules : pas de CDN,
  // fonctionne hors ligne, pas de duplication de fichiers.
  app.use('/vendor/xterm', express.static(vendorDir('@xterm/xterm/lib/xterm.mjs')));
  app.use('/vendor/xterm', express.static(vendorDir('@xterm/xterm/css/xterm.css')));
  app.use('/vendor/xterm-addon-fit', express.static(vendorDir('@xterm/addon-fit/lib/addon-fit.mjs')));

  app.use(express.static(PUBLIC_DIR));

  const server = createHttpServer(app);
  attachWebSocketServer(server, deps.sessions);
  if (repositories instanceof RepositoryAssociations) {
    server.on('close', () => {
      void repositories.stop().catch((error: unknown) => console.error('Arrêt des associations :', error));
    });
  }
  if (copilot instanceof CopilotService) {
    server.on('close', () => {
      void copilot.stop().catch((error: unknown) => console.error('Arrêt Copilot :', error));
    });
  }
  if (implementation instanceof ImplementationService) {
    server.on('close', () => {
      void implementation.clear().catch((error: unknown) => console.error('Arrêt des implémentations :', error));
    });
  }
  if (azurePortal instanceof AzurePortalConnection) {
    server.on('close', () => {
      void azurePortal.stop().catch((error: unknown) => console.error('Arrêt Azure Portal :', error));
    });
  }
  return server;
}
