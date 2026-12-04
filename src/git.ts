import { must, type Runner } from './shell.ts';

export class Git {
  readonly root: string;
  private readonly run: Runner;

  constructor(root: string, run: Runner) {
    this.root = root;
    this.run = run;
  }

  out(args: readonly string[]): string {
    return must(this.run('git', args, { cwd: this.root }), `git ${args.join(' ')}`).trim();
  }

  ok(args: readonly string[]): boolean {
    return this.run('git', args, { cwd: this.root }).status === 0;
  }

  lines(args: readonly string[]): string[] {
    return this.out(args)
      .split('\n')
      .filter((line) => line !== '');
  }

  exists(ref: string): boolean {
    return this.ok(['rev-parse', '-q', '--verify', `${ref}^{commit}`]);
  }

  mainRef(main: string): string | null {
    for (const ref of [`refs/remotes/origin/${main}`, `refs/heads/${main}`]) if (this.exists(ref)) return ref;
    return null;
  }

  tagsMerged(ref: string): string[] {
    return this.lines(['tag', '--merged', ref]);
  }

  tags(): string[] {
    return this.lines(['tag', '--list']);
  }

  remoteBranches(): string[] {
    return this.lines(['for-each-ref', '--format=%(refname:strip=3)', 'refs/remotes/origin']).filter(
      (name) => name !== 'HEAD',
    );
  }

  currentBranch(): string | null {
    const ran = this.run('git', ['branch', '--show-current'], { cwd: this.root });
    const name = ran.status === 0 ? ran.stdout.trim() : '';
    return name === '' ? null : name;
  }

  localBranches(): string[] {
    return this.lines(['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads']);
  }

  isAncestor(ancestor: string, of: string): boolean {
    return this.ok(['merge-base', '--is-ancestor', ancestor, of]);
  }

  show(ref: string, path: string): string | null {
    const ran = this.run('git', ['show', `${ref}:${path}`], { cwd: this.root });
    return ran.status === 0 ? ran.stdout : null;
  }

  originRepository(): string | null {
    const ran = this.run('git', ['remote', 'get-url', 'origin'], { cwd: this.root });
    if (ran.status !== 0) return null;
    const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(ran.stdout.trim());
    return match ? `${match[1]}/${match[2]}` : null;
  }
}
