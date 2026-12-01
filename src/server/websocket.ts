import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type { PtySession, PtySessionManager } from './pty-session-manager.js';

interface ClientMessage {
  type: 'input' | 'resize';
  data?: string;
  cols?: number;
  rows?: number;
}

export function attachWebSocketServer(server: HttpServer, sessions: PtySessionManager): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request: IncomingMessage, socket, head) => {
    const url = new URL(request.url ?? '', 'http://localhost');
    if (url.pathname !== '/pty') {
      socket.destroy();
      return;
    }
    const sessionId = url.searchParams.get('session');
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (!session) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      attachSession(ws, session);
    });
  });

  return wss;
}

function attachSession(ws: WebSocket, session: PtySession): void {
  let exited = false;

  session.pty.onData((chunk) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'data', data: chunk }));
    }
  });

  session.pty.onExit(({ exitCode }) => {
    exited = true;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'exit', exitCode }));
      ws.close();
    }
  });

  ws.on('message', (raw) => {
    let message: ClientMessage;
    try {
      message = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      return;
    }
    if (message.type === 'input' && typeof message.data === 'string') {
      session.pty.write(message.data);
    } else if (message.type === 'resize' && message.cols && message.rows) {
      session.pty.resize(message.cols, message.rows);
    }
  });

  // Fermer l'onglet = fermer la session (limitation documentee, voir plan).
  ws.on('close', () => {
    if (!exited) {
      session.pty.kill();
    }
  });
}
