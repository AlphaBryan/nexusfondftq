import type { Request } from 'express';

export function isLocalHost(host: string | undefined): boolean {
  return /^(?:127\.0\.0\.1|localhost):\d+$/i.test(host ?? '');
}

export function isLocalJsonRequest(request: Request): boolean {
  return isLocalHost(request.get('host'))
    && request.get('origin') === `http://${request.get('host')}`
    && Boolean(request.is('application/json'));
}
