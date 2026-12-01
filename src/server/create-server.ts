import express from 'express';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { PUBLIC_DIR } from '../paths.js';
import { createApiRouter, type RouteDeps } from './routes.js';
import { attachWebSocketServer } from './websocket.js';

const require = createRequire(import.meta.url);

function vendorDir(packageJsonSubpath: string): string {
  return dirname(require.resolve(packageJsonSubpath));
}

export function createServer(deps: RouteDeps): Server {
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(deps));

  // Assets navigateur de xterm.js servis depuis node_modules : pas de CDN,
  // fonctionne hors ligne, pas de duplication de fichiers.
  app.use('/vendor/xterm', express.static(vendorDir('@xterm/xterm/lib/xterm.mjs')));
  app.use('/vendor/xterm', express.static(vendorDir('@xterm/xterm/css/xterm.css')));
  app.use('/vendor/xterm-addon-fit', express.static(vendorDir('@xterm/addon-fit/lib/addon-fit.mjs')));

  app.use(express.static(PUBLIC_DIR));

  const server = createHttpServer(app);
  attachWebSocketServer(server, deps.sessions);
  return server;
}
