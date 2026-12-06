import type { Context } from '../context.ts';
import { relayCurrent, relayRefusals, relaySteps, relaysOf } from '../pieces/answers.ts';
import { VERSION } from '../version.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import {
  type Apps,
  appsIn,
  FLY_TOKEN,
  downSteps,
  flyRefusals,
  previewRing,
  previewsOf,
  upSteps,
} from '../pieces/fly.ts';

export interface PreviewOptions {
  readonly pull: number;
  readonly down: boolean;
  readonly acting: boolean;
}

export function previewPlan(ctx: Context, options: PreviewOptions): Plan {
  const { pull, down, acting } = options;
  const ring = previewRing(ctx);
  if (ring === null)
    throw new MarqueeError(
      'config',
      'No ring in marquee.yaml has `previews`: name a `fly` target in the ring that previews pull requests.',
    );
  const previews = previewsOf(ctx, ring, pull);
  const refusals: Refusal[] = flyRefusals(ctx, previews, acting, !down);
  const found = down ? null : ctx.record.pullRequest(pull);
  const says = [`Marquee reads ${ctx.record.where}.`];
  const commit = ctx.git.out(['rev-parse', 'HEAD']);
  if (!down) {
    if (found === null)
      refusals.push({ gate: 'preview', says: `The record holds no pull request #${pull}.` });
    else if (found.state !== 'open')
      refusals.push({
        gate: 'preview',
        says: `#${pull} is ${found.state}, so it gets no preview: marquee preview ${pull} --down takes one down.`,
      });
    else
      says.push(
        `#${pull}, ${JSON.stringify(found.title)} from ${found.head}, previews on ${ring.name} at ${previews.map((each) => each.address).join(' and ')}, from ${commit.slice(0, 12)}.`,
      );
  } else {
    says.push(
      `#${pull}'s ${previews.length === 1 ? 'preview' : 'previews'} on ${ring.name} ${previews.length === 1 ? 'goes' : 'go'} down: ${previews.map((each) => each.app).join(', ')}.`,
    );
  }
  const apps = new Map<string, Apps>();
  const appsOf = (org: string): Apps => {
    if (!apps.has(org)) apps.set(org, appsIn(ctx, org, refusals));
    return apps.get(org)!;
  };
  const steps: Step[] = previews.flatMap((preview) =>
    down
      ? downSteps(ctx, preview, appsOf(preview.fly.org), pull)
      : upSteps(ctx, preview, appsOf(preview.fly.org), pull, commit),
  );
  if (down && steps.every((step) => step.skip !== undefined)) steps.splice(0);
  const relays = down ? [] : relaysOf(ctx, ring);
  const stale = relays.filter((relay) => {
    const current = Boolean(ctx.env[FLY_TOKEN]) && relayCurrent(ctx, relay);
    if (current)
      says.push(`${relay.app} runs Marquee ${VERSION}'s answers relay already, for these previews.`);
    return !current;
  });
  refusals.push(...relayRefusals(ctx, stale, acting));
  for (const relay of stale) steps.push(...relaySteps(ctx, relay, appsOf(relay.org)));
  return {
    command: 'preview',
    says,
    facts: {
      ring: ring.name,
      pull,
      commit,
      previews: previews.map((each) => ({
        target: each.fly.target,
        app: each.app,
        address: each.address,
        environment: each.environment,
      })),
    },
    refusals,
    steps,
  };
}
