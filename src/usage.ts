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
    name: 'init',
    synopsis: 'marquee init [--config <file>] [--yes] [--json]',
    says: 'Writes a first marquee.yaml from what the repository already does: its package.json and the workflows in .github/workflows. It takes over the npm package, GitHub Pages, release lines, Ashlar, Cast and Rehearse gates, reserved-name hashes, family tarballs, the formatter after the version, upgrade guides and the files that say which version added something, and names what it leaves for you, such as desktop builds and Cloud Run deploys. It writes nothing when the file exists.',
    exits:
      '0 once the file is written or planned, 1 when it is already there, or 2 when the folder is not in a git repository.',
    since: '0.9.0',
    options: [
      {
        flag: '--config',
        value: '<file>',
        says: "Writes this file instead of marquee.yaml at the repository's root.",
        since: '0.9.0',
      },
      {
        flag: '--yes',
        says: 'Writes the file. Without it, init shows the file and writes nothing.',
        since: '0.9.0',
      },
      COMMON_OPTIONS[0]!,
    ],
    example: 'marquee init --yes',
  },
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
      'marquee plan <ring> [--release <tag>] [--input-commit <sha>] [--json] [--config <file>] [--record <github|file:path>]',
    says: "Prints everything moving a release into a ring would do, step by step with each command and API call, and every gate that refuses it. It changes nothing. Without --release, the release is the version file's version.",
    exits:
      '0 when the plan holds, 1 when a gate refuses it, or 2 when the ring, the release or the config is wrong.',
    since: '0.1.0',
    options: [
      { flag: '--release', value: '<tag>', says: 'The release to plan, such as v1.2.0.', since: '0.1.0' },
      {
        flag: '--input-commit',
        value: '<sha>',
        says: "Plans with the ring's input as this commit holds it.",
        since: '0.5.0',
      },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee plan production --release v1.2.0',
  },
  {
    name: 'mcp',
    synopsis: 'marquee mcp',
    says: "Starts an MCP server on stdio, for agents. Its tools mirror the commands that read: status and plan, each answering with the same JSON as --json and with that command's schema as its output schema. It changes nothing, writes only the protocol on stdout, and stops when its client closes it.",
    exits: '0 when the client closes it, or 2 when it is given arguments.',
    since: '0.6.0',
    options: [],
    example: 'marquee mcp',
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
    synopsis: 'marquee version [--yes] [--json] [--record <github|file:path>]',
    says: 'Plans the version step: Changesets\' version command, the changelog\'s new section placed under its introduction and dated, "unreleased" replaced with the version, and the format command. On main, it first raises one waiting changeset to minor when the next version is one an open line could take, so main stays above every line.',
    exits: '0, or 1 when a step fails, or 2 when the config is wrong.',
    since: '0.2.0',
    options: [{ flag: '--yes', says: 'Does what the plan says.', since: '0.2.0' }, ...COMMON_OPTIONS],
    example: 'marquee version --yes',
  },
  {
    name: 'release',
    synopsis: 'marquee release [--yes] [--json] [--record <github|file:path>]',
    says: 'Plans the release of the version the version file holds: the release gates, every unit built once (or kept when none of its paths changed), told.json and its diff, manifest.json and SHA256SUMS, the tag, the GitHub Release, npm when NPM_PUBLISH is on, and, for a project without rings, the Deployment that records it. Each step that is already done is left out, so it finishes a release that stopped halfway.',
    exits: '0, 1 when a gate refuses or a step fails, or 2 when the config or the record is wrong.',
    since: '0.2.0',
    options: [{ flag: '--yes', says: 'Does what the plan says.', since: '0.2.0' }, ...COMMON_OPTIONS],
    example: 'marquee release',
  },
  {
    name: 'docs',
    synopsis: 'marquee docs [--out <folder>] [--yes] [--json] [--record <github|file:path>]',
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
    name: 'report',
    synopsis:
      'marquee report [--pr <n>] [--sha <sha>] [--from <check.json>] [--base <ref>] [--name <check>] [--yes] [--json]',
    says: "Turns every gate's answer into the family report: one comment on the pull request, updated in place, and one check run whose annotations land on their lines and whose previews come first. It runs the gates at pr, or reads what marquee check --json printed. It needs no ring, line or release.",
    exits:
      '0 once the report is written, even when a gate fails (the check run carries that), 1 when a step fails, or 2 when the command or a file is wrong.',
    since: '0.8.0',
    options: [
      {
        flag: '--pr',
        value: '<n>',
        says: "The pull request to comment on; the workflow's own by default.",
        since: '0.8.0',
      },
      {
        flag: '--sha',
        value: '<sha>',
        says: "The commit the check run reports on; the pull request's head by default.",
        since: '0.8.0',
      },
      {
        flag: '--from',
        value: '<file>',
        says: 'Reads the gates from what marquee check --json printed, instead of running them.',
        since: '0.8.0',
      },
      {
        flag: '--base',
        value: '<ref>',
        says: "What the gates compare the change with; the pull request's base by default.",
        since: '0.8.0',
      },
      {
        flag: '--name',
        value: '<check>',
        says: "The check run's name, which a branch rule can require; Marquee by default.",
        since: '0.8.0',
      },
      { flag: '--yes', says: 'Writes the comment and the check run.', since: '0.8.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee report --pr 212 --yes',
  },
  {
    name: 'preview',
    synopsis: 'marquee preview <n> [--down] [--yes] [--json] [--record <github|file:path>]',
    says: "Brings up pull request <n>'s preview on Fly, on the ring whose previews name a fly target: the app the target names for <n>, made if it isn't there, given its secrets from the custody, deployed from this checkout with Fly's own builders, smoked, and recorded as a transient Deployment at https://<app>.fly.dev/. With --down, it takes the app down and marks the Deployment inactive. It reaches Fly with FLY_API_TOKEN.",
    exits:
      '0 once the preview is up, down or planned, 1 when it is refused (a closed pull request, no FLY_API_TOKEN with --yes, a secret the custody lacks) or a step fails, or 2 when the command or the config is wrong.',
    since: 'unreleased',
    options: [
      {
        flag: '--down',
        says: 'Takes the preview down: destroys the app and marks its Deployment inactive. Used when the pull request merges or closes.',
        since: 'unreleased',
      },
      { flag: '--yes', says: 'Does what the plan says.', since: 'unreleased' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee preview 212 --yes',
  },
  {
    name: 'hotfix',
    synopsis:
      'marquee hotfix (--pr <n>[,<n>…] | --commit <sha>[,<sha>…] | --forward) [--yes] [--json] [--record <github|file:path>]',
    says: 'Ships a fix without the work waiting on main. With --pr or --commit, it cuts the release line from the tag production runs (or moves a line cut from an older tag, when nothing on it would be lost), cherry-picks the fixes onto it in order with -x, checks each with git merge-tree first, pushes them as a branch and opens the pull request into the line. A pick that conflicts is refused, with the commands to port it by hand. With --forward, on a line, it brings every fix main lacks forward to main the same way.',
    exits:
      '0, 1 when a pick conflicts or a step fails, or 2 when the command, the config or the record is wrong.',
    since: '0.3.0',
    options: [
      {
        flag: '--pr',
        value: '<n>[,<n>…]',
        says: 'The merged pull requests into main whose fixes ship.',
        since: '0.3.0',
      },
      {
        flag: '--commit',
        value: '<sha>[,<sha>…]',
        says: 'Commits to pick instead, merge commits included.',
        since: '0.3.0',
      },
      {
        flag: '--forward',
        says: "On a line: open the pull request that brings the line's fixes forward to main.",
        since: '0.3.0',
      },
      { flag: '--yes', says: 'Does what the plan says.', since: '0.3.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee hotfix --pr 212',
  },
  {
    name: 'promote',
    synopsis:
      'marquee promote <release> <ring> [--rollout <percent>] [--input-commit <sha>] [--yes] [--json]',
    says: "Moves a release into a ring: approval, the order of rings (a line's release enters the first hotfix ring), the flow-back gate, migration kinds and needs, the range the servers accept, the ring's gates, then the database's expanding migrations, the servers (a 0% candidate, a smoke, the jobs, then traffic, the worker first; plan mode in this version), the contracting and the environment's migrations, each desktop channel's feed (a channel never offers less than the one after it), the Release published at the last ring, and a Deployment recording who approved, each channel's version, the migrations applied, the revisions and the input commit.",
    exits:
      '0, 1 when a gate refuses or a step fails, or 2 when the command, the config or the record is wrong.',
    since: '0.4.0',
    options: [
      {
        flag: '--rollout',
        value: '<percent>',
        says: "Offers the release's desktop to this share of users, where the feed allows it.",
        since: '0.4.0',
      },
      {
        flag: '--input-commit',
        value: '<sha>',
        says: "Deploys with the ring's input as this commit holds it, instead of the newest on main, or, for a line's release, the one the ring runs with.",
        since: '0.5.0',
      },
      { flag: '--yes', says: 'Does what the plan says.', since: '0.4.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee promote v1.1.0 beta --yes',
  },
  {
    name: 'rollback',
    synopsis: 'marquee rollback <ring> [--yes] [--json] [--record <github|file:path>]',
    says: "Moves a ring back to the release that ran there before, refused when a migration between them doesn't only expand or the older servers wouldn't accept a desktop a channel offers. Desktop channels are paused, never moved back: installed copies stay, and the fix ships forward. Servers move their traffic back to the revisions the older release recorded, the worker first (plan mode in this version); data never goes back. A library's npm dist-tag points back. A Deployment records the rollback.",
    exits:
      '0, 1 when a gate refuses or a step fails, or 2 when the command, the config or the record is wrong.',
    since: '0.4.0',
    options: [{ flag: '--yes', says: 'Does what the plan says.', since: '0.4.0' }, ...COMMON_OPTIONS],
    example: 'marquee rollback stable',
  },
  {
    name: 'build',
    synopsis: 'marquee build <unit> --identity <identity> --target <target> [--yes] [--json]',
    says: 'Builds one desktop unit for one identity and target on this machine, signs it when its custody holds every secret it needs, and keeps the files in .marquee/parts/, where marquee release takes them instead of building again. A hosted runner per target runs it, then one job runs marquee release.',
    exits: '0, 1 when a step fails, or 2 when the command or the config is wrong.',
    since: '0.4.0',
    options: [
      { flag: '--identity', value: '<identity>', says: 'The identity to build.', since: '0.4.0' },
      {
        flag: '--target',
        value: '<target>',
        says: 'The target to build, such as linux-x64.',
        since: '0.4.0',
      },
      { flag: '--yes', says: 'Does what the plan says.', since: '0.4.0' },
      ...COMMON_OPTIONS,
    ],
    example: 'marquee build app --identity prod --target linux-x64 --yes',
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
