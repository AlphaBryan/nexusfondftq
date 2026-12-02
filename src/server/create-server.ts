import express from 'express';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { PUBLIC_DIR } from '../paths.js';
import { createApiRouter, type RouteDeps } from './routes.js';
import { attachWebSocketServer } from './websocket.js';
import { CopilotService } from '../copilot.js';

const require = createRequire(import.meta.url);

function vendorDir(packageJsonSubpath: string): string {
  return dirname(require.resolve(packageJsonSubpath));
}

export function createServer(deps: RouteDeps): Server {
  const copilot = deps.copilot ?? new CopilotService();
  const app = express();
  app.use((req, res, next) => {
    if (!/^127\.0\.0\.1:\d+$/.test(req.get('host') ?? '')) {
      res.status(403).send('Accès local uniquement');
      return;
    }
    next();
  });
  app.use(express.json());
  app.use('/api', createApiRouter({ ...deps, copilot }));

  // Assets navigateur de xterm.js servis depuis node_modules : pas de CDN,
  // fonctionne hors ligne, pas de duplication de fichiers.
  app.use('/vendor/xterm', express.static(vendorDir('@xterm/xterm/lib/xterm.mjs')));
  app.use('/vendor/xterm', express.static(vendorDir('@xterm/xterm/css/xterm.css')));
  app.use('/vendor/xterm-addon-fit', express.static(vendorDir('@xterm/addon-fit/lib/addon-fit.mjs')));

  app.use(express.static(PUBLIC_DIR));

  const server = createHttpServer(app);
  attachWebSocketServer(server, deps.sessions);
  if (copilot instanceof CopilotService) {
    server.on('close', () => {
      void copilot.stop().catch((error: unknown) => console.error('Arrêt Copilot :', error));
    });
  }
  return server;
}
