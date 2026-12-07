---
title: Sign without one machine
description: Keep signing keys in custody, sign on throwaway hosted runners for tagged releases only, and refuse a signing step whose secrets the job doesn't hold, so no release needs one person's computer.
type: guides
---

A key that lives on one laptop stops every release the day that laptop does. Marquee signs as a command run after the
build, with secrets it reads from a **custody**, by name only. Any runner that reaches the custody can sign, and so
can any maintainer whose own identity reaches it.

## Name the custody

```yaml title="marquee.yaml"
custody:
  release: { adapter: github-environment, environment: release }
```

| Adapter              | Where the secrets come from                                                        |
| -------------------- | ---------------------------------------------------------------------------------- |
| `github-environment` | A GitHub environment's secrets. In Actions, the job must run in that environment.  |
| `secret-manager`     | Google Secret Manager, through the job's own identity. Plan mode in this version.  |
| `env`                | The environment variables of whatever runs Marquee, with nothing checked: a proof. |

Limit the environment to `v*` tags with a deployment policy, so only a tagged release reaches the keys, and build
every target on GitHub's hosted runners, which are thrown away after each job: a self-hosted runner keeps what a
signing job leaves on its disk. [Run the jobs on your own runners](/guides/run-on-your-own-runners/) says which jobs a
runner of your own can take.

## Say what each OS needs

```yaml title="marquee.yaml"
units:
  app:
    kind: electron
    identities: [prod]
    targets: [linux-x64, macos-arm64]
    build: node scripts/build.mjs {identity} {target}
    out: out/{identity}/{target}
    sign:
      run: node scripts/sign.mjs {identity} {target} {out}
      custody: release
      needs:
        macos: [CSC_LINK, CSC_KEY_PASSWORD, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER]
        linux: []
custody:
  release: { adapter: github-environment, environment: release }
```

`needs` is a list for every target, or a list per OS, so a Linux runner isn't asked for Apple's certificate.
The reusable workflows pass the job's secrets as `MARQUEE_SECRETS`; Marquee hands the signing command only the names
it needs, and prints no value.

## What Marquee refuses

Before anything runs, the plan is refused when:

- the custody holds no secret a target's signing needs, as in
  `release holds no CSC_LINK, which signing app on macos-arm64 needs.`
- in Actions, the job says it runs in another environment than the custody names (`MARQUEE_ENVIRONMENT`, which the
  reusable workflows set from the job's `environment`).

Both are consistency checks, not the control: the job declares its own environment, and outside Actions nothing is
checked. What keeps the keys safe is GitHub's environment, with a deployment policy that lets only `v*` tags in.

## Keep a second way to sign

- **macOS:** a second, CI-only Developer ID certificate and a team API key for notarisation, in custody. The owner's
  own certificate on any Mac is the fallback, not the only way.
- **Linux:** no OS signature exists to make; the updater checks the release's checksums, and `SHA256SUMS` can be
  signed with a key in a cloud KMS.
- Once a quarter, cut a release with the owner's computer switched off.
