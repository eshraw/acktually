import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Reviews } from './review.mjs';

const MAX_BODY = 100_000;

export function createServer({ reviews, token }) {
  const expected = Buffer.from(`Bearer ${token}`);
  return http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      // Any web page can reach localhost, so only a caller with the token is served.
      const given = Buffer.from(req.headers.authorization ?? '');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        return send(401, { error: 'Wrong token. Copy it again from the helper into the extension options.' });
      }
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/check') {
        await reviews.check(url.searchParams.get('tool'));
        return send(200, {});
      }
      if (req.method === 'GET' && url.pathname === '/review') {
        const { entries } = await reviews.load(url.searchParams.get('pr'), url.searchParams.get('tool'));
        return send(200, { entries });
      }
      if (req.method === 'POST' && url.pathname === '/ask') {
        let text = '';
        for await (const chunk of req) {
          text += chunk;
          if (text.length > MAX_BODY) return send(413, { error: 'That question is too long.' });
        }
        const { pr, tool, file, question } = JSON.parse(text);
        for (const v of [file, question]) if (v !== undefined && typeof v !== 'string') return send(400, { error: 'Bad request.' });
        return send(200, { id: await reviews.ask({ pr, tool, file, question }) });
      }
      send(404, { error: 'Not found.' });
    } catch (e) {
      send(400, { error: e.message, needsOptions: e.needsOptions });
    }
  });
}

function loadToken(home) {
  const file = path.join(home, 'token');
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    const token = randomBytes(24).toString('hex');
    writeFileSync(file, token, { mode: 0o600 });
    return token;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const home = process.env.ACKTUALLY_HOME ?? path.join(os.homedir(), '.acktually');
  const port = Number(process.env.ACKTUALLY_PORT ?? 4517);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const token = loadToken(home);
  createServer({ reviews: new Reviews({ home }), token }).listen(port, '127.0.0.1', () => {
    console.log(`Acktually helper is running on http://127.0.0.1:${port}`);
    console.log(`Token for the extension options: ${token}`);
  });
}
