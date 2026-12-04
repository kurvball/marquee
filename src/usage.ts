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
    'without --yes. In this version, status and plan only read.',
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
