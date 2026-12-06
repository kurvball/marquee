import { createServer } from 'node:http';
import { relay } from '../src/relay/answers.ts';

const comments = [];
const github = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://github').pathname;
  let text = '';
  req.on('data', (chunk) => (text += chunk));
  req.on('end', () => {
    const body = text ? JSON.parse(text) : {};
    const send = (status, value) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (path === '/user') return send(200, { login: 'answers-bot' });
    if (path === '/repos/acme/app/pulls/7')
      return send(200, { state: 'open', head: { sha: '9c1f0e2d4b6a8c0e2f4a6b8d0c2e4f6a8b0d2c4e' } });
    if (path === '/repos/acme/app/deployments')
      return send(200, [{ sha: '9c1f0e2d4b6a8c0e2f4a6b8d0c2e4f6a8b0d2c4e' }]);
    if (path === '/repos/acme/app/issues/7/comments' && req.method === 'GET') return send(200, comments);
    if (path === '/repos/acme/app/issues/7/comments' && req.method === 'POST') {
      comments.push({ id: comments.length + 1, body: body.body, user: { login: 'answers-bot' } });
      return send(201, comments.at(-1));
    }
    const edited = /^\/repos\/acme\/app\/issues\/comments\/(\d+)$/.exec(path);
    if (edited && req.method === 'PATCH') {
      comments[Number(edited[1]) - 1].body = body.body;
      return send(200, comments[Number(edited[1]) - 1]);
    }
    return send(404, { message: 'Not Found' });
  });
});
await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve));

let minute = 0;
const server = relay({
  repository: 'acme/app',
  previews: [{ app: 'acme-pr-{number}', environment: 'staging/acme-pr-{number}' }],
  token: 'contract-token',
  version: '1.1.0',
  github: `http://127.0.0.1:${github.address().port}`,
  now: () => new Date(Date.UTC(2026, 11, 6, 14, (minute += 1))),
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

for (const answer of [
  { name: 'Sam Rivera', works: true, page: 'https://acme-pr-7.fly.dev/cart' },
  { name: 'Noor', works: false, note: 'The total stays at zero after I add a pen.' },
]) {
  const said = await fetch(`http://127.0.0.1:${server.address().port}/answers`, {
    method: 'POST',
    headers: { origin: 'https://acme-pr-7.fly.dev', 'content-type': 'application/json' },
    body: JSON.stringify(answer),
  });
  if (said.status !== 201) throw new Error(`The relay answered ${said.status}: ${await said.text()}`);
}
server.close();
github.close();

const fenced = /```json\n([\s\S]*?)\n```/.exec(comments[0].body);
process.stdout.write(`${JSON.stringify(JSON.parse(fenced[1]), null, 2)}\n`);
