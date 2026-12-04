export interface OptionSpec {
  readonly flag: string;
  readonly value?: string;
  readonly says: string;
  readonly since: string;
}

export interface CommandSpec {
  readonly name: string;
  readonly synopsis: string;
  readonly says: string;
  readonly exits: string;
  readonly since: string;
  readonly options: readonly OptionSpec[];
  readonly example: string;
}

export const COMMON_OPTIONS: readonly OptionSpec[] = [
  {
    flag: '--json',
    says: 'Prints one JSON object, described by its schema in schema/v1/, instead of what a person reads.',
    since: '0.1.0',
  },
  {
    flag: '--config',
    value: '<file>',
    says: 'Reads this config file instead of the nearest marquee.yaml.',
    since: '0.1.0',
  },
  {
    flag: '--record',
    value: '<github|file:path>',
    says: 'Where the record is: GitHub, through gh (the default, or MARQUEE_RECORD), or one JSON file.',
    since: '0.1.0',
  },
];

export const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'status',
    synopsis: 'marquee status [--json] [--config <file>] [--record <github|file:path>]',
    says: 'Says what runs in each ring, which release production runs and where Marquee read it, and the open release lines. It reads, and changes nothing.',
    exits: "0, or 2 when the config or the record can't be read: no gh, no access, or a broken file record.",
    since: '0.1.0',
    options: COMMON_OPTIONS,
    example: 'marquee status',
  },
  {
    name: 'plan',
    synopsis:
      'marquee plan <ring> [--release <tag>] [--json] [--config <file>] [--record <github|file:path>]',
    says: "Prints everything moving a release into a ring would do, step by step with each command and API call, and every gate that refuses it. It changes nothing. Without --release, the release is the version file's version.",
    exits:
      '0 when the plan holds, 1 when a gate refuses it, or 2 when the ring, the release or the config is wrong.',
    since: '0.1.0',
    options: [
      { flag: '--release', value: '<tag>', says: 'The release to plan, such as v1.2.0.', since: '0.1.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee plan production --release v1.2.0',
  },
  {
    name: 'check',
    synopsis: 'marquee check [--at pr|release|hotfix|ring] [--base <ref>] [--only <gate,…>] [--json]',
    says: 'Runs the gates for one moment: the built-ins (names, changeset, forbid at pr) and every gate whose `at` lists it. A gate passes when it exits 0 and prints one JSON value without "ok": false.',
    exits: '0 when every gate passes, 1 when one fails, or 2 when the config is wrong.',
    since: '0.2.0',
    options: [
      {
        flag: '--at',
        value: '<moment>',
        says: 'pr (the default), release, hotfix or ring.',
        since: '0.2.0',
      },
      {
        flag: '--base',
        value: '<ref>',
        says: "What the change is compared with: origin/<main> unless it's given.",
        since: '0.2.0',
      },
      { flag: '--only', value: '<gate,…>', says: 'Runs only these gates.', since: '0.2.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee check --at pr --base origin/main',
  },
  {
    name: 'names',
    synopsis: 'marquee names [--event | --commits <range> | --history | --stdin] [--config <file>]',
    says: "The private-names guard. With no option it checks every tracked file and its path; --event, in GitHub Actions, a pull request's title, body, branch and commits, or the pushed commits; --commits a range; --history every commit; --stdin the text given. It reads the hashes in `names.reserved`.",
    exits: '0 when no reserved name is found, 1 when one is, or 2 when the command or the config is wrong.',
    since: '0.2.0',
    options: [
      {
        flag: '--config',
        value: '<file>',
        says: 'Reads this config file instead of the nearest marquee.yaml.',
        since: '0.2.0',
      },
    ],
    example: 'marquee names --commits origin/main..HEAD',
  },
  {
    name: 'version',
    synopsis: 'marquee version [--yes] [--json]',
    says: 'Plans the version step: Changesets\' version command, the changelog\'s new section placed under its introduction and dated, "unreleased" replaced with the version, and the format command. On main, it first raises one waiting changeset to minor when the next version is one an open line could take, so main stays above every line.',
    exits: '0, or 1 when a step fails, or 2 when the config is wrong.',
    since: '0.2.0',
    options: [{ flag: '--yes', says: 'Does what the plan says.', since: '0.2.0' }, ...COMMON_OPTIONS],
    example: 'marquee version --yes',
  },
  {
    name: 'release',
    synopsis: 'marquee release [--yes] [--json]',
    says: 'Plans the release of the version the version file holds: the release gates, every unit built once (or kept when none of its paths changed), told.json and its diff, manifest.json and SHA256SUMS, the tag, the GitHub Release, npm when NPM_PUBLISH is on, and, for a project without rings, the Deployment that records it. Each step that is already done is left out, so it finishes a release that stopped halfway.',
    exits: '0, 1 when a gate refuses or a step fails, or 2 when the config or the record is wrong.',
    since: '0.2.0',
    options: [{ flag: '--yes', says: 'Does what the plan says.', since: '0.2.0' }, ...COMMON_OPTIONS],
    example: 'marquee release',
  },
  {
    name: 'docs',
    synopsis: 'marquee docs [--out <folder>] [--yes] [--json]',
    says: "Plans the docs site from Release assets: the release production runs serves /, and each older major's last release serves /v<major>/. Nothing is built: each release built its docs at its tag. With DOCS_PAGES on, it also sets the Pages domain.",
    exits: '0, 1 when a step fails, or 2 when the config or the record is wrong.',
    since: '0.2.0',
    options: [
      {
        flag: '--out',
        value: '<folder>',
        says: 'Where the site is put together, `_site` unless given.',
        since: '0.2.0',
      },
      { flag: '--yes', says: 'Does what the plan says.', since: '0.2.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee docs --out _site --yes',
  },
  {
    name: 'hotfix',
    synopsis: 'marquee hotfix (--pr <n>[,<n>…] | --commit <sha>[,<sha>…] | --forward) [--yes] [--json]',
    says: 'Ships a fix without the work waiting on main. With --pr or --commit, it cuts the release line from the tag production runs (or moves a line cut from an older tag, when nothing on it would be lost), cherry-picks the fixes onto it in order with -x, checks each with git merge-tree first, pushes them as a branch and opens the pull request into the line. A pick that conflicts is refused, with the commands to port it by hand. With --forward, on a line, it brings every fix main lacks forward to main the same way.',
    exits:
      '0, 1 when a pick conflicts or a step fails, or 2 when the command, the config or the record is wrong.',
    since: 'unreleased',
    options: [
      {
        flag: '--pr',
        value: '<n>[,<n>…]',
        says: 'The merged pull requests into main whose fixes ship.',
        since: 'unreleased',
      },
      {
        flag: '--commit',
        value: '<sha>[,<sha>…]',
        says: 'Commits to pick instead, merge commits included.',
        since: 'unreleased',
      },
      {
        flag: '--forward',
        says: "On a line: open the pull request that brings the line's fixes forward to main.",
        since: 'unreleased',
      },
      { flag: '--yes', says: 'Does what the plan says.', since: 'unreleased' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee hotfix --pr 212',
  },
  {
    name: 'help',
    synopsis: 'marquee help',
    says: 'Prints the commands and their options.',
    exits: '0.',
    since: '0.1.0',
    options: [],
    example: 'marquee help',
  },
  {
    name: '--version',
    synopsis: 'marquee --version',
    says: "Prints Marquee's version.",
    exits: '0.',
    since: '0.1.0',
    options: [],
    example: 'marquee --version',
  },
];

export function helpText(): string {
  const lines = [
    'Marquee releases a project through the rings it chooses. Every command prints its plan, and changes nothing',
    'without --yes.',
    '',
    'Usage:',
    ...COMMANDS.map((command) => `  ${command.synopsis}`),
    '',
    'marquee <command> --help says more about one command. Docs: https://marquee.kurvball.ca',
  ];
  return `${lines.join('\n')}\n`;
}

export const isCommand = (name: string): boolean => COMMANDS.some((command) => command.name === name);

export function commandHelp(name: string): string {
  const command = COMMANDS.find((each) => each.name === name);
  if (!command) return helpText();
  const label = (option: OptionSpec): string => `${option.flag}${option.value ? ` ${option.value}` : ''}`;
  const width = Math.max(0, ...command.options.map((option) => label(option).length));
  const options = command.options.map((option) => `  ${label(option).padEnd(width)}  ${option.says}`);
  const lines = [`Usage: ${command.synopsis}`, '', command.says];
  if (options.length > 0) lines.push('', 'Options:', ...options);
  lines.push('', `It exits with ${command.exits}`);
  return `${lines.join('\n')}\n`;
}
