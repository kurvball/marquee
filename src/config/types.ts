export type Moment = 'pr' | 'release' | 'hotfix' | 'ring';

export type MigrationKind = 'expand' | 'contract';

export interface NpmUnit {
  readonly kind: 'npm';
  readonly name: string;
  readonly paths: readonly string[];
  readonly dir: string;
}

export interface PagesUnit {
  readonly kind: 'pages';
  readonly name: string;
  readonly paths: readonly string[];
  readonly build: string;
  readonly out: string;
  readonly domain: string | null;
  readonly frozen: boolean;
}

export interface ImageUnit {
  readonly kind: 'image';
  readonly name: string;
  readonly paths: readonly string[];
  readonly build: string;
}

export interface Signing {
  readonly run: string;
  readonly custody: string;
  readonly needs: Readonly<Record<string, readonly string[]>>;
}

export interface DesktopUnit {
  readonly kind: 'electron' | 'tauri';
  readonly name: string;
  readonly paths: readonly string[];
  readonly identities: readonly string[];
  readonly targets: readonly string[];
  readonly build: string;
  readonly out: string;
  readonly sign: Signing | null;
}

export interface ManifestSource {
  readonly file: string;
  readonly list: string;
  readonly name: string;
  readonly checksum: string | null;
  readonly path: string | null;
}

export interface MigrationsUnit {
  readonly kind: 'migrations';
  readonly name: string;
  readonly paths: readonly string[];
  readonly dir: string | null;
  readonly manifest: ManifestSource | null;
  readonly kinds: Readonly<Record<string, MigrationKind>>;
  readonly needs: Readonly<Record<string, string>>;
  readonly orderCheck: string | null;
  readonly previousCheck: string | null;
}

export interface StoreUnit {
  readonly kind: 'store';
  readonly name: string;
  readonly paths: readonly string[];
  readonly sample: string;
  readonly check: string;
}

export interface FilesUnit {
  readonly kind: 'files';
  readonly name: string;
  readonly paths: readonly string[];
  readonly build: string | null;
  readonly out: string;
}

export type Unit = NpmUnit | PagesUnit | ImageUnit | DesktopUnit | MigrationsUnit | StoreUnit | FilesUnit;

export interface RingDesktop {
  readonly unit: string;
  readonly identity: string;
  readonly channels: readonly string[];
  readonly feed: string;
}

export interface Ring {
  readonly name: string;
  readonly after: string | null;
  readonly approvers: readonly string[];
  readonly hotfix: boolean;
  readonly gates: readonly string[];
  readonly servers: string | null;
  readonly database: string | null;
  readonly desktop: RingDesktop | null;
  readonly input: string | null;
  readonly previews: readonly string[];
}

export interface Target {
  readonly name: string;
  readonly adapter: string;
  readonly options: Readonly<Record<string, unknown>>;
}

export interface Gate {
  readonly name: string;
  readonly at: readonly Moment[];
  readonly run: string;
  readonly rings: readonly string[] | null;
}

export interface Forbid {
  readonly path: string;
  readonly matches: string | null;
  readonly why: string;
}

export interface Custody {
  readonly name: string;
  readonly adapter: 'github-environment' | 'secret-manager' | 'env';
  readonly environment: string | null;
  readonly project: string | null;
}

export interface FamilyDependency {
  readonly package: string;
  readonly repository: string;
}

export interface Config {
  readonly file: string;
  readonly root: string;
  readonly repository: string | null;
  readonly versionFile: string;
  readonly tag: string;
  readonly lines: {
    readonly main: string;
    readonly release: string | null;
    readonly fixLands: 'main' | 'line';
  };
  readonly units: readonly Unit[];
  readonly rings: readonly Ring[];
  readonly implicitRing: boolean;
  readonly targets: readonly Target[];
  readonly gates: readonly Gate[];
  readonly names: readonly string[];
  readonly forbid: readonly Forbid[];
  readonly custody: readonly Custody[];
  readonly family: readonly FamilyDependency[];
  readonly told: string | null;
  readonly desktopMinimum: string | null;
  readonly changelog: { readonly file: string; readonly format: string | null };
  readonly docs: { readonly upgrade: string | null; readonly since: readonly string[] };
}
