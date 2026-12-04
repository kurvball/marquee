# Shared docs components

Five components every Kurvball docs site uses, written here first. Copy the folder's `.astro` files and
`project.ts` into your site's `src/components/`, then change the two constants in `project.ts` to your
repository and package. They need only Astro and Starlight.

| Component            | Use it for                                               | Example                                                       |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| `PackageManagerTabs` | One install or run command, shown for pnpm, npm and Yarn | `<PackageManagerTabs exec="ashlar check" />`                  |
| `Since`              | The "Added in" badge on a reference entry                | `<Since v="1.2.0" />`, or `<Since v="unreleased" />`          |
| `ReadMore`           | One sentence with one link, at the end of a section      | `<ReadMore>See [The ratchet](/concepts/ratchet/).</ReadMore>` |
| `DontEditWarning`    | A banner, in local dev only, on a generated page         | `<DontEditWarning source="src/usage.ts" />`                   |
| `SourcePR`           | The pull request link on an upgrade-guide entry          | `<SourcePR number={42} />`                                    |

`PackageManagerTabs` takes `add` (with `dev` for a dev dependency) or `exec`, and syncs its tabs on
`package-managers`, so one choice applies to the whole site.

`Since` reads `unreleased` until a release replaces it: the release's version script rewrites `v="unreleased"`
in the docs to the version it releases.

`SiteTitle.astro` is the sixth file to copy: it overrides Starlight's site title to show the version from
`package.json` in the header. Register it in `astro.config.mjs` under `starlight({ components: { SiteTitle } })`,
and fix its import path to your `package.json`.
