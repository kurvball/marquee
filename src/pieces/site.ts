import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function shipped(name: string): { readonly path: string; readonly file: string } {
  const ts = fileURLToPath(new URL(`../relay/${name}.ts`, import.meta.url));
  return existsSync(ts)
    ? { path: ts, file: `${name}.mts` }
    : { path: fileURLToPath(new URL(`../relay/${name}.js`, import.meta.url)), file: `${name}.mjs` };
}

export function serviceToml(app: string, check: string, env: Readonly<Record<string, string>> = {}): string {
  const vars = Object.entries(env).map(([name, value]) => `  ${name} = '${value}'`);
  return [
    `app = '${app}'`,
    '',
    '[build]',
    "  dockerfile = 'Dockerfile'",
    '',
    ...(vars.length > 0 ? ['[env]', ...vars, ''] : []),
    '[http_service]',
    '  internal_port = 8080',
    '  force_https = true',
    "  auto_stop_machines = 'stop'",
    '  auto_start_machines = true',
    '  min_machines_running = 0',
    '',
    '[[http_service.checks]]',
    "  grace_period = '5s'",
    "  interval = '30s'",
    "  method = 'GET'",
    `  path = '${check}'`,
    "  timeout = '5s'",
    '',
    '[[vm]]',
    "  memory = '256mb'",
    "  cpu_kind = 'shared'",
    '  cpus = 1',
    '',
  ].join('\n');
}

export const siteFolder = (app: string): string => join('.marquee', 'site', app);

export function writeSite(root: string, folder: string, app: string): void {
  const into = join(root, siteFolder(app));
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  const from = realpathSync(join(root, folder));
  cpSync(from, join(into, 'site'), {
    recursive: true,
    filter: (path) => path === from || (!lstatSync(path).isSymbolicLink() && !basename(path).startsWith('.')),
  });
  const { path, file } = shipped('static');
  copyFileSync(path, join(into, file));
  writeFileSync(
    join(into, 'Dockerfile'),
    [
      'FROM node:24-alpine',
      'WORKDIR /srv',
      `COPY ${file} /srv/${file}`,
      'COPY --chown=node:node site /srv/site',
      'USER node',
      'ENV PORT=8080 MARQUEE_SITE=/srv/site',
      `CMD ["node", "/srv/${file}"]`,
      '',
    ].join('\n'),
  );
  writeFileSync(join(into, 'fly.toml'), serviceToml(app, '/'));
}
