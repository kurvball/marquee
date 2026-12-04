export { configFrom, loadConfig } from './config/load.ts';
export type { Config, Gate, Ring, Target, Unit } from './config/types.ts';
export { contextFor, type Context } from './context.ts';
export { MarqueeError } from './errors.ts';
export { FileRecord } from './record/file.ts';
export { GitHubRecord } from './record/github.ts';
export type { Deployment, Release, RecordStore } from './record/types.ts';
export { VERSION } from './version.ts';
