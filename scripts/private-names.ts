import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const RESERVED: ReadonlySet<string> = new Set([
  '2da6b8469bef50bac52c74a888801564739c60191cebcd404b00d23e11e4aeaf',
  '162094c4d87101ff5aca2e655c39a40744052b4e1deb3f100391d45946db0bec',
  '8ba17dab9c42da0746392aa175b0062d63efde4345c12baf5736673eda70277c',
  'dab15e9fc243cf5ffc4f386f770b97e2b716e334e05972eb96dda08d107e1c96',
  '8aa77e6c635e3e956c30f54c0761517ddf804837082a96341b22e5e180f9aab4',
  '01e0b25aaf5130be66053be7549607e298ecdae84a5d14685d8d20562b5329e6',
  '05344ef11e506c6c4ec9a66c770718d4bb7558abf2d0e0708131740b7235be15',
  '0b7bb498be2e6bd96fd66cad5897daf6b46d626400d8b8298612bf67f64308ad',
  '0f05d94c5a65d9b5449879b0e57bf04d32f651bd319d83e695587532d3e0d6e7',
  '116324e983359d4ff492d3039a4def18a53ad73ee9ba74d04f2556a38655f0cf',
  '13e68e3e95fbd5c4dc81bed6272b3f842ace7517b535285bc2d3df4cd05e51ad',
  '14061ce0ffa1025978c6d2909da6a04afe6ea90c9fecf5a58a7a65d6ca5a1475',
  '14a2055c494c515a5cd5c1aa820818a7cbdb5e4098091e8627e61871358abb36',
  '1618af53b86b4fe1ed79117ce19d5933d2c6b430ce086c228c62480193645b1c',
  '1b8679d58f8822a622f032d38788fba1815815941432f7a56ffa118700e48c06',
  '1bf3600a1ef1ed1eef09fe580df991d8ecacdae46e4145e92211bcc44cdccfa2',
  '1d84127d628a9439a9f760be9e1042f3ce808a4b2a70cca86d4eaa3101465a6b',
  '1e7c31094ab78e216e6475722c252967f09b6f117e16682aabdff5f1dc28435c',
  '235d69233bb4c67b9eb5a15bd9d02567ccf196140c0535150a09bee9e5b30a76',
  '23a703ea6d9fbac50af96f8960709895ec33549ce146f6c86a2548d1a7c61198',
  '277a3b7c0951e8f653d86b951bb029ec7c25cb99a70cdfe38ea8ae02758d4cde',
  '2a79980767a5b07e1124fab5da8c67f214d1f396d7313818d5496258889380e5',
  '2aa5dd1e46b316e1361db8e2cb875acf32f9edc1bc90d39d367c6f95fb84de9d',
  '2b6cab7191a6ee153f3797bde552c3b45066a09281d48c8086ffca6403ca425d',
  '2ba6c5c311efc685b67c26924ab7ae5a16059fe4f19e8c7b9bf0b7b2582cc857',
  '2dfb0b5ecf83ff290e562ab9678d6b6ef43f4e9fe7545696a7278cda818a4f94',
  '2e05131496fb568d7accc2191c5591642b253f51c2aca36649aab325044953b5',
  '38c0827c9c59e4051e0c921be42c33f33de8d03ccc0a13f614df8888fefa2782',
  '3d1d085545c635093d98dd0d091d95c9ec9d24ed981149576c61254d53c57d24',
  '3e22c16f205da027bc62e63aaf95d334e351abbd04d9389546346d5e8166c67c',
  '3e5b4bb13c2e7af4965cf565f5497055f9fb294b7373ee57e67f250f6d92f84e',
  '415f8a79716ac71e5cb2022ce4e355181bbe8ddd9814a13eabb80573d4c63f32',
  '447b7b55153e3c73f07711ef6f81ce5f39cea9cbc319e9a7586e7508a24dd6f7',
  '44eb158d15f321be0a09015b780c7639f3fa6e9ef5e562a094296ae60985034e',
  '4c34ba26772958ab9731d170c50ff6062d39272639ec6ac88217932f34280062',
  '4fb821c977388a29b5661b8c0f4566ad7632c9e0d2d27243520c69ebc1bb6e35',
  '51437a17e1fb1e64f073b6d9cb64ee3aafad949478558d40e18e7f02ec1fdf04',
  '532a2bc3e4faa37a0cd6bcd1408989d63e020e264ad6b1b4a37109209b53da88',
  '57907dc068bdc9916bf5c1d11863a7a0e27e8ff94ee3123cd056174f14cf1b01',
  '579d537ced938264577fb755359dcedc357c02c4476e271150e20b7a5b0fb3f0',
  '5c3e90ddc44d56d93a4f64b2654a6a5e71b47ed5efac861b272446731d9acbe5',
  '5efda30106862fd2b2476d008d42077c669fd2d5130c67220807d1feeeaf2852',
  '5f5ba48b25ee0016e66689e8cabd3586e427a04d0e130b35d2757dfe96d732b0',
  '61c24b82485a916a8245769eeff2523866a1acecab19cda3eb5260c9dd3b036d',
  '63e3d4bce2c814e07d60a2153dd52c11166bdd727a160f30c2f34588b1a44077',
  '65dc47668c72050da13d6587c286be367356fea46f55c3c884894b5865d24be2',
  '69658fe0a3588c8ff5d7537ef57559b4a67f3ab6c7b1ec3260b023812f5c40f8',
  '6a98ffc9da8191c8d297d4f4d1db0e57589e0929dc1fa4ae3c2e6bf4225c23c5',
  '6b353efccaf7239f484162cefd072dbd0eada69e6c448fd2eb385abf5fad43ce',
  '703fb91863caefbbe937aac9750c1cc12900d9b86422daaa6bfb425a6b6e8980',
  '74dd5bb74bd1b266a7ecc58edd03627b24cd1dc4e69b44333b239de38ba365aa',
  '7629d987447d5c809ec48b309cb9b7f6eabf83e8494a4e6832da868044b85b26',
  '764e690669fe57e3833ba87865b62e7c98bc7df6fc76fb9e7901a1bbfc3f212b',
  '79d36b7ad5579581b99d40f8f415fb6d424440e08fab812b7aa043a693a2168e',
  '7d3dc55fbfaa1949182e7c41a862ca68d90966a130b4a6c967663924d3ea5709',
  '7e8118b216585a82ef7b6529a02d19f3e2eb33c40a8b4a56f1b5592346295030',
  '80fdc7ff46522cac3b52f13783d51c06d6508f2745dec5b61d4ea5728209b6de',
  '828d0c8c9a85d8ab5cfb6038307d3facd4a53714f96f00286f8a0fda0599e957',
  '85f4697e979ad7788200bcec7989ce90469276ed587373f8b10f3d4833253e47',
  '8807823b8bfc0f21e30fff87d3871074431db507086be3daf29d6654cbc91373',
  '8904df64519a74076be1c7e0134f18879c117b403d60f22b5a47acd96fa1d0e5',
  '8ac91c2ec782550e77986831dfaa0ffb0e94a250411da9c025e0d3ca248c6b35',
  '8bf3d9dd13e8db94bd5f3bd80964040196fbc2544b0700ee4f90cbb24068b633',
  '8f67e390e390c1494aea8a27d426d7062c5533224a27d6d8da8796dba73dfbd0',
  '921426044787375fe22f9cb9f1cbd1792bb6845749c7120549f7e4887dd03085',
  '93221437d20d7c821035695a0209d88da61f5a5a7fe46fff23c39b34810d3c64',
  '9c83491cdde7404e7ec2be885370408e86a9b3639d3b850d8adaa68fb0fc381f',
  '9d675745997cc8d7707342e8d830145b793fed68d490545e3b316be47410a4e9',
  '9ff851e2f40f776686c60a35db74841db1df825f24ed9cdb766bd5730837845c',
  'a139a9c634593590c760d3f30a7a873ed3f47fea43ca97f15ccdabd7e21541fa',
  'a289c9dfb60c4234921f7f4cfcec83b9155b0abdcc5130798356974a074cd941',
  'a2a693bd532b7282d994cce69825f0f75b1bc10b35288127b011b3f4bc42ccb8',
  'a470a788712da302eaad7b00fcae2757654da94406229c0c3ab4f2600dd7f14f',
  'a7aff8c35ff12214dd82fb200eb4c38a6c89aca8a059aa3ae12053e1476d5014',
  'ab69e6e740f999ea449f541ea97e8312e0d140cfc3aa5938807f5f2a0606f3ff',
  'ac76c5c9a82498640aaaf1f4dc98846bbf58803ac63dd8d2205623f35bc84cd2',
  'ae77abe52226a5cdee2cdc1545c5d42daaded6181c8ab9c3a07ea31a5d4b5195',
  'b23894c9368f523358f474671abda04b5a0319e997e316011a297fdabaff2e0a',
  'b4a7e8ac0213312d7d59190ea852249f67fd765157421ff4a75e650ce2107bfb',
  'b5abf1ad5fa56f9d6aa49863dcafb341b429f2d9cfcf472faa0ec4b6c018d26d',
  'b5c481080d0462326eb492d1e741312772ec4cc5ae42e00121dc88d6898198d0',
  'b68010674e22fc3f821dd25338223a39fb3e29b618533a1390898780620a5409',
  'b6b30d3102c6a3fadfdb142155de9b1c3a3f3583266a2207d86512ad3a5ed1b5',
  'bd5f59fa7b2c380b9186b145a8a8cf2823ee67e846d8b6034ce7a4695ae2837a',
  'c13e25e5648c25e745cd8960e9b87b180737d1b092b6e9a4b3c231d8149a2483',
  'c22fd10146d6650f275c45a0d31b9053778eae59304709e0bf948b52a8ff2bba',
  'c2ba79ffe815d38fd098e6a86753f4c09a5592e2f4ddfe5b7b4995a7a4433332',
  'c8a62bc18c6da97621c315fd6019291f4dc1e1ad96d3a61c7706fdacdee5dbde',
  'd056490f5dfef7a43b49dc293c6edfce3ea052bda50ae6f1d7df757cdaa06269',
  'd158d8029ffbecb6b37f7ee7a14dc1c172bc65c2fbb8d597aae70c7e9434d1f4',
  'd49f1ed49e3a84cc2c5500d732e562b7beceaa99e839cde1bfdfa505e7c345d9',
  'd4a25f0a6827adb117ee14bbce453cbefecb60a4fb09bd4e7e6f2d53b622ab2d',
  'd845b0c2699b085fbc2f1b27f05e98fb87f74277b109eff18cfb00dd44bdd074',
  'ddd9f7166227923054cd73e9b0bc969f1bec6c79bccb6bf0c9ee47c632214543',
  'de10f34ee88ec07461ad3e2c4030e5934933ef24d74e25f58e20104a2646a290',
  'e2685c95a4fbc187c3acaedc48a41066262145df99b5bfc0a30177bf8cd51daf',
  'e3a44023591bcdbd48cde4946954eef416c1d8d7c560815efc8c15751d2d5898',
  'e8939b46dfd5ca53a3d9947836ff57083de4d01e887dddfcd6b1c3ec950bfed5',
  'ec12488bcb5f394738f91932e1403a8f1b68a848498f248f1d41310f76707495',
  'ec791a1806f5a7646c825a24df2bd3edea9671b355fddc01993ed2804127a020',
  'edb489bf6231d05a1f42e96abdf90183b0b7a0d085f82491046af1c78b3cd4ca',
  'f0201f32bd1e981ed1345b7210544e524b14947e42ddfe9b5bf83470ffe0666e',
  'f2bf6fb883c138a3c1e66ef5d2cc15fa6549c4f631673835ef9c2b3b7d4da999',
  'f2d44b73c2714c52c7944978b6a884b13fd133750ee886b1c33f0d9ecd7d1402',
  'f371a26b05e195cd7dfbb93055d9e61526893764c794c248d154108801c20429',
  'fa96645ebaf6c55dc456c57b8ff2ea8bfdc4e5b5471ba87911115bcc9a01d889',
  'fe44099ebc97f7bb43e8497d746ec1cb87880424f2248ad17bfc42d39fe2530e',
  'ff48cfce817b0ef2fdc620037f8baab73b9b7dd01460ab4c9978241a82025c3c',
]);
const TOKEN = /[\p{L}\p{N}_]+/gu;
const NO_COMMIT = /^0+$/;

export interface Text {
  where: string;
  text: string;
}

export interface Guard {
  root: string;
  reserved: ReadonlySet<string>;
  eventPath?: string;
  stdin?: () => string;
}

interface Said {
  code: number;
  out: string;
  err: string;
}

interface GitHubEvent {
  pull_request?: {
    title?: string;
    body?: string | null;
    head?: { ref?: string; sha?: string };
    base?: { sha?: string };
  };
  before?: string;
  after?: string;
  ref?: string;
  repository?: { default_branch?: string };
}

export const hashOf = (word: string): string => createHash('sha256').update(word.toLowerCase()).digest('hex');

const plain = (token: string): string => token.normalize('NFD').replace(/\p{M}/gu, '');

export function piecesOf(token: string): string[] {
  const word = plain(token);
  const pieces = word
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}]+|\s+/u)
    .filter((piece) => piece !== '');
  const forms = [word, ...pieces];
  return [
    ...new Set([...forms, ...forms.filter((form) => /s$/i.test(form)).map((form) => form.slice(0, -1))]),
  ];
}

export function placesIn({ where, text }: Text, reserved: ReadonlySet<string>): string[] {
  return text
    .split('\n')
    .flatMap((line, i) =>
      [...line.matchAll(TOKEN)]
        .filter((match) => piecesOf(match[0]).some((piece) => reserved.has(hashOf(piece))))
        .map((match) => `${where}:${i + 1}:${match.index + 1}`),
    );
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const succeeds = (root: string, args: string[]): boolean => {
  try {
    git(root, args);
    return true;
  } catch {
    return false;
  }
};

function trackedFiles(options: Guard): Text[] {
  return git(options.root, ['ls-files', '-z'])
    .split('\0')
    .filter((file) => file !== '' && existsSync(join(options.root, file)))
    .flatMap((file) => {
      const text = readFileSync(join(options.root, file), 'utf8');
      const path = { where: `${file} (its path)`, text: file };
      return text.includes('\0') ? [path] : [path, { where: file, text }];
    });
}

export function commitsIn(root: string, range: string[]): Text[] {
  if (range.length === 0) return [];
  const hashes = git(root, ['rev-list', ...range])
    .split('\n')
    .filter(Boolean);
  return hashes.flatMap((hash) => {
    const short = hash.slice(0, 7);
    const message = git(root, ['log', '-1', '--format=%B', hash]);
    const patch = git(root, [
      '-c',
      'core.quotePath=false',
      'show',
      '-m',
      '--first-parent',
      '--format=',
      '--unified=0',
      '--no-color',
      '--no-ext-diff',
      '-M',
      hash,
    ]);
    const texts: Text[] = [{ where: `commit ${short} message`, text: message }];
    let file = '';
    for (const line of patch.split('\n')) {
      if (line.startsWith('+++ ')) {
        file = line.replace(/^\+\+\+ (b\/)?/, '');
        if (file !== '/dev/null') texts.push({ where: `commit ${short} path`, text: file });
      } else if (line.startsWith('rename to ')) {
        texts.push({ where: `commit ${short} path`, text: line.slice('rename to '.length) });
      } else if (line.startsWith('+') && !line.startsWith('+++')) {
        texts.push({ where: `commit ${short} adds to ${file}`, text: line.slice(1) });
      }
    }
    return texts;
  });
}

export function rangeOf(
  root: string,
  from: string | undefined,
  to: string | undefined,
  ref?: string,
): string[] {
  if (!to || NO_COMMIT.test(to)) return [];
  if (from && !NO_COMMIT.test(from) && succeeds(root, ['cat-file', '-e', `${from}^{commit}`])) {
    return [`${from}..${to}`];
  }
  const others = git(root, ['for-each-ref', '--format=%(refname)', 'refs/remotes/origin'])
    .split('\n')
    .filter((name) => name !== '' && !name.endsWith('/HEAD') && name !== `refs/remotes/origin/${ref ?? ''}`);
  return [to, '--not', ...others];
}

function eventTexts(options: Guard): Text[] {
  if (!options.eventPath) throw new Error('--event reads GITHUB_EVENT_PATH, which GitHub Actions sets.');
  const event = JSON.parse(readFileSync(options.eventPath, 'utf8')) as GitHubEvent;
  const pr = event.pull_request;
  if (pr) {
    const commits = commitsIn(options.root, rangeOf(options.root, pr.base?.sha, pr.head?.sha, pr.head?.ref));
    if (!commits.some((text) => text.where.endsWith(' message'))) {
      throw new Error(
        "The pull request's commits couldn't be read: its range from the base to the head held none.",
      );
    }
    return [
      { where: 'pull request title', text: pr.title ?? '' },
      { where: 'pull request body', text: pr.body ?? '' },
      { where: 'branch name', text: pr.head?.ref ?? '' },
      ...commits,
    ];
  }
  if (event.after) {
    const ref = event.ref?.replace(/^refs\/heads\//, '');
    return commitsIn(options.root, rangeOf(options.root, event.before, event.after, ref));
  }
  const main = event.repository?.default_branch ?? 'main';
  return commitsIn(options.root, [`origin/${main}..HEAD`]);
}

function verdict(texts: Text[], what: string, reserved: ReadonlySet<string>): Said {
  if (texts.length === 0) return { code: 0, out: `Nothing to check: ${what} holds no text.\n`, err: '' };
  const found = texts.flatMap((text) => placesIn(text, reserved));
  const commits = texts.filter((text) => text.where.endsWith(' message')).length;
  const counted =
    commits > 0 ? `${texts.length} texts, from ${commits} commits and more` : `${texts.length} texts`;
  if (found.length === 0) return { code: 0, out: `No reserved names in ${counted}: ${what}.\n`, err: '' };
  const lines = found.map((place) => `${place} uses a name reserved for a private project.`);
  const advice = 'Reword each with a neutral name. AGENTS.md says why some names are reserved.';
  return { code: 1, out: '', err: `${[...lines, '', advice].join('\n')}\n` };
}

const USAGE = [
  'Usage: node scripts/private-names.ts [--event | --commits <range> | --history | --stdin]',
  '  With no option, it checks every tracked file and its path.',
  '  --event     in GitHub Actions: the pull request title, body and branch, and every commit in it, or the pushed commits',
  '  --commits   every commit in a range (origin/main..HEAD by default): its message, the paths it touches, the lines it adds',
  '  --history   every commit on every branch, as --commits does: run it before the repository goes public',
  '  --stdin     the text given on standard input, such as a title and a body before they are sent',
].join('\n');

export function guard(args: string[], options: Guard): Said {
  const [mode, value] = args;
  if (mode === undefined)
    return verdict(trackedFiles(options), 'the tracked files and their paths', options.reserved);
  if (mode === '--event')
    return verdict(eventTexts(options), 'the event’s titles, bodies, branches and commits', options.reserved);
  if (mode === '--commits') {
    return verdict(
      commitsIn(options.root, [value ?? 'origin/main..HEAD']),
      `the commits in ${value ?? 'origin/main..HEAD'}`,
      options.reserved,
    );
  }
  if (mode === '--history')
    return verdict(commitsIn(options.root, ['--all']), 'every commit on every branch', options.reserved);
  if (mode === '--stdin' && options.stdin)
    return verdict([{ where: 'stdin', text: options.stdin() }], 'the text given', options.reserved);
  return { code: 2, out: '', err: `${USAGE}\n` };
}

const extra = (process.env.PRIVATE_NAMES_EXTRA_HASHES ?? '')
  .split(',')
  .filter((hash) => /^[0-9a-f]{64}$/.test(hash));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const said = guard(process.argv.slice(2), {
    root: ROOT,
    reserved: new Set([...RESERVED, ...extra]),
    eventPath: process.env.GITHUB_EVENT_PATH,
    stdin: () => readFileSync(0, 'utf8'),
  });
  process.stdout.write(said.out);
  process.stderr.write(said.err);
  process.exitCode = said.code;
}
