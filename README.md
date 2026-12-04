# Marquee

Marquee releases a project through the rings it chooses. It builds each release once at its tag, moves that same
release from ring to ring (a server environment, a desktop channel, or simply "published" for a library), and ships a
hotfix from the tag production runs without the work waiting in staging. Gates are any command that answers in JSON,
and every record lives on GitHub.

[Docs](https://marquee.kurvball.ca) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) ·
[Changelog](CHANGELOG.md) · [AI policy](AI_POLICY.md)

## Status

Marquee is being built in phases toward 1.0.0, as [docs/plans/v1.md](docs/plans/v1.md) says. It reads the record and
plans (`status`, `plan`), runs the gates (`check`, `names`), releases a library (`version`, `release`, `docs`), built
once at the tag and recorded on GitHub, and ships a hotfix from the tag production runs (`hotfix`), with a flow-back gate
that refuses any release lacking a fix production has. Marquee releases itself this way.

## An example

A library names its package and its docs, and a line for patches to an older major:

```yaml
lines:
  release: release/{major}.x
units:
  package: { kind: npm }
  docs: { kind: pages, build: pnpm docs:build, out: docs/dist, domain: lib.acme.dev }
gates:
  ashlar: { at: [pr], run: 'pnpm exec ashlar check --gate --since {base}' }
```

```console
$ pnpm exec marquee status
Production runs v2.1.0, from Deployment 11.
Open lines:
  release/1.x  v1.4.1  runs in production/release-1.x
```

[Get started](https://marquee.kurvball.ca/get-started/) goes from an empty folder to a planned release.

## Install

Marquee isn't on npm. Each version is a [GitHub Release](https://github.com/kurvball/marquee/releases) with the
package's tarball attached:

```sh
pnpm add -D https://github.com/kurvball/marquee/releases/download/v<version>/kurvball-marquee-<version>.tgz
pnpm exec marquee --version
```

Marquee needs Node 22.18 or later, Git, and the GitHub CLI (`gh`).

## The name

The project is Marquee and its package is `@kurvball/marquee`: Marquee is made by [Kurvball](https://www.kurvball.ca)
and ships under Kurvball's scope. A marquee is the sign outside a theatre saying what's playing now, as
`marquee status` says what runs in each ring. npm's unscoped `marquee` is someone else's package, so never run a bare
`npx marquee`.

## Where to ask

Questions and ideas go to [Discussions](https://github.com/kurvball/marquee/discussions), bugs to the issue form, and
security problems to [SECURITY.md](SECURITY.md).

## Licence

MIT, © 2026 Kurvball. See [LICENSE](LICENSE). The licence covers the code, not the names Kurvball, Marquee, Ashlar,
Rehearse, Cast or Oriel: a project built on Marquee that uses its name says it isn't affiliated with Kurvball.
