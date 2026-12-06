import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [into, ...args] = process.argv.slice(2);
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const repo = resolve(into, 'repo');
const sameEveryRun = '2026-01-01T00:00:00Z';
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_AUTHOR_NAME: 'Marquee',
  GIT_AUTHOR_EMAIL: 'marquee@example.com',
  GIT_COMMITTER_NAME: 'Marquee',
  GIT_COMMITTER_EMAIL: 'marquee@example.com',
  GIT_AUTHOR_DATE: sameEveryRun,
  GIT_COMMITTER_DATE: sameEveryRun,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  MARQUEE_RECORD: 'file:record.json',
};
const git = (...each) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...each], { cwd: repo, env, stdio: 'ignore' });
const write = (file, text) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

rmSync(repo, { recursive: true, force: true });
mkdirSync(repo, { recursive: true });
write('package.json', json({ name: '@acme/lib', version: '2.0.0', homepage: 'https://lib.acme.dev/' }));
write(
  'marquee.yaml',
  [
    'lines:',
    '  release: release/{major}.x',
    'units:',
    '  package: { kind: npm }',
    'gates:',
    '  answer: { at: [pr], run: node gate.mjs }',
    '',
  ].join('\n'),
);
write(
  'gate.mjs',
  `console.log(JSON.stringify(${JSON.stringify({
    v: 1,
    ok: true,
    summary: 'No count rose',
    details: '| Rule | Before | After |\n| --- | ---: | ---: |\n| `max-lines` | 2 | 1 |',
    annotations: [
      {
        file: 'src/a.ts',
        line: 3,
        level: 'notice',
        title: 'max-lines',
        message: 'One fewer.',
        id: 'max-lines:src/a.ts',
      },
    ],
    links: [{ title: 'The rules', url: 'https://example.com/rules/', kind: 'docs' }],
    tool: { name: 'answer', version: '1.0.0' },
  })}));\n`,
);
write(
  '.github/workflows/release.yml',
  [
    'on:',
    '  push:',
    "    branches: [main, 'release/*']",
    'jobs:',
    '  release:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: changesets/action@v1',
    '        with:',
    '          version: npx changeset version && npx prettier --write CHANGELOG.md',
    '          publish: npx changeset publish',
    '',
  ].join('\n'),
);
write('.gitignore', 'record.json\n');
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-qm', 'The library');
git('tag', '-a', 'v2.0.0', '-m', 'v2.0.0');
write('package.json', json({ name: '@acme/lib', version: '2.1.0', homepage: 'https://lib.acme.dev/' }));
write(
  'CHANGELOG.md',
  '# @acme/lib\n\n## 2.1.0\n\n### Minor Changes\n\n- The board exports as a spreadsheet.\n\n## 2.0.0\n\n### Major Changes\n\n- The first release.\n',
);
git('add', '-A');
git('commit', '-qm', 'Version 2.1.0');
write(
  'record.json',
  json({
    v: 1,
    repository: 'acme/lib',
    releases: [
      {
        tag: 'v2.0.0',
        draft: false,
        prerelease: false,
        createdAt: '2026-01-01T00:00:00Z',
        publishedAt: '2026-01-01T00:00:01Z',
        assets: [
          { name: 'acme-lib-2.0.0.tgz', size: 1024 },
          { name: 'manifest.json', size: 512 },
        ],
      },
    ],
    deployments: [
      {
        id: '1',
        environment: 'production',
        ref: 'v2.0.0',
        task: 'marquee:promote',
        payload: { release: 'v2.0.0', line: 'main' },
        createdAt: '2026-01-01T00:00:02Z',
        creator: 'acme-owner',
        state: 'success',
      },
    ],
  }),
);

if (args[0] === 'preview') {
  write(
    'fly.toml',
    "primary_region = 'yyz'\n\n[http_service]\n  internal_port = 8080\n  auto_stop_machines = 'stop'\n",
  );
  write(
    'marquee.preview.yaml',
    [
      'targets:',
      "  previews: { adapter: fly, org: acme, app: 'acme-lib-pr-{number}', smoke: 'curl -fsS {url}' }",
      'rings:',
      '  staging: { previews: previews }',
      '  production: { after: staging }',
      '',
    ].join('\n'),
  );
  write(
    'record.json',
    json({
      v: 1,
      repository: 'acme/lib',
      releases: [],
      deployments: [],
      pulls: [
        {
          number: 7,
          title: 'Export the board',
          state: 'open',
          base: 'main',
          head: 'export',
          mergeCommit: null,
          labels: [],
        },
      ],
    }),
  );
}

const ran = spawnSync(process.execPath, [cli, ...args], { cwd: repo, env, encoding: 'utf8' });
const places = [...new Set([repo, realpathSync(repo)])];
const tidy = (text) => places.reduce((all, place) => all.replaceAll(place, '<repo>'), text);
process.stdout.write(tidy(ran.stdout));
process.stderr.write(tidy(ran.stderr));
process.exitCode = ran.status ?? 2;
