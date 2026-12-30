import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, runTranslatePage, sendJson } from '../lib/aiBackend.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Dữ liệu JSON gửi lên không hợp lệ.' });
    return;
  }

  const result = await runTranslatePage(body);
  sendJson(res, result.status, result.body);
}
