import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPublicConfig, sendJson } from '../lib/aiBackend.js';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }
  sendJson(res, 200, getPublicConfig());
}
