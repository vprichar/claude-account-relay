# Publishing checklist

Steps are listed in order. Items marked **[HUMAN]** need a person's decision or account; nothing here has been executed.
Sources: `orca plugin install --help`, `orca plugin release-entry --help`, `orca plugin catalog --help`, and the public
docs in `stablyai/orca` (`docs/reference/plugin-authoring.md`, `plugin-catalog.md`, `plugin-listing-policy.md`) and
`stablyai/orca-plugins` (`CONTRIBUTING.md`, `REVIEW_POLICY.md`), read on 2026-12-12.

## 0. Decide before anything else

- **[HUMAN]** Which GitHub user or organization owns the repository. Orca derives the publisher from the repository owner
  (install key `vprichar.claude-account-relay`); the manifest `publisher` field is deprecated and is deliberately left out.
  Owners named `stablyai`, `official`, `anthropic`, `openai`, `github` or starting with `orca` are reserved.
- **[HUMAN]** Repository name and visibility (public is needed for the community listing and for installs without credentials).
- **[HUMAN]** Whether to keep the id `relevo-cuentas` (Spanish) or rename it. Renaming changes the install key.
- **[HUMAN]** Confirm the plugin is free to use with no tracking (the listing policy requires both). It is, as written.

## 1. Prepare the manifest

- **[HUMAN]** Replace `"repository": "TODO: https://github.com/vprichar/claude-account-relay"` in `orca-plugin.json` with the real repository URL.
  The validator accepts any string there, so it will not warn you if you forget.
- Optional: add `homepage` (https only) and `author` (an object, not a string).
- `license` is `MIT` and `LICENSE` is present, as the review policy requires them to match.
- `engines.orca` is `>=1.4.248`; a `.ts` entry (`main`) needs at least `>=1.4.246`, so this is consistent.

## 2. Create the repository  **[HUMAN]**

```sh
gh repo create vprichar/claude-account-relay --public --source . --push      # creates a repo: a human decision
```

## 3. Validate, commit, tag

```sh
orca plugin validate .
orca plugin test .
# bump "version" in orca-plugin.json for any change after a release; a released version is never rebuilt
git commit -am "Release 0.4.0"
git tag -a v0.4.0 -m v0.4.0
git push origin main v0.4.0
```

`orca plugin release-entry .` hashes the committed HEAD, so commit first. It also works with no tag; the tag is what
makes Orca (and the community listing) treat a commit as version `v0.4.0`.

## 4a. Direct install from GitHub (no catalog needed)

Confirmed in `orca plugin install --help`:

```sh
orca plugin install vprichar/claude-account-relay               # newest vX.Y.Z tag, else the default branch; pinned to the exact commit
orca plugin install vprichar/claude-account-relay@v0.4.0        # a specific tag
```

Because the plugin runs code (`trusted-worker`), the first run fails with `approval_required`, lists what it would be
granted and prints the command to re-run with `--approve <fingerprint>`. The user approves; the fingerprint is bound to
that plugin, version, files and access. Git URL installs show as `Unverified`.

## 4b. Community listing

Per `stablyai/orca-plugins/CONTRIBUTING.md`, community plugins live in the author's repository and are listed
automatically; do NOT open a PR adding a community plugin to `stablyai/orca-plugins` (it will be closed).

1. Repository is public.
2. **[HUMAN]** Add the topic: `gh repo edit vprichar/claude-account-relay --add-topic orca-plugin`.
3. Push a `vX.Y.Z` tag (step 3).
4. Check status at `https://www.onorca.dev/plugins/vprichar/claude-account-relay` (the docs also mention `orca.dev/plugins/...`; use whichever resolves).

Listing rules (`plugin-listing-policy.md`): free to install and use, no impersonation, no obfuscated or minified-to-hide
code, no tracking or data collection, no explicit content. The community catalog records the numeric owner and repository
IDs on first listing and pauses new versions after a rename or transfer until Stably confirms it. Each listed version is permanent.

## 4c. Official catalog

Only for plugins Stably maintains (published under `stablyai`, in `plugins/<name>/`). A third-party plugin is not added
there. Not applicable unless Stably invites it.

## 4d. Your own catalog (optional)

`orca plugin release-entry . --json` prints the release entry to paste into an `orca-catalog.json` (newest release first,
`commit` a full 40-character SHA). Users add it with `orca plugin catalog add OWNER/CATALOG-REPO` and approve it.

## What I could not confirm

- Whether the community listing involves any manual review for `trusted-worker` plugins. `REVIEW_POLICY.md` requires
  extra scrutiny for them, but it is written for the official catalog (a maintainer must merge); the community path is
  described as automatic. Not confirmed either way.
- How quickly a tag appears in the community directory, and whether the `orca-plugin` topic plus a tag is enough on its own.
- Whether `orca plugin release-entry` accepts the `TODO` placeholder in `repository` for a real release (it did in the local run, see the report).
- The canonical directory domain (`onorca.dev` vs `orca.dev`): both appear in the docs.

## Still to do by hand

- Add an icon and set the GitHub "Social preview" image (Settings, Social preview). GitHub only allows uploading it manually. The logo is not chosen yet and nothing was generated.

## Status (2026-12-13)

- Repo public, topic `orca-plugin` set, tag `v0.4.0` and GitHub release published.
- Directory check right after publishing: `https://www.onorca.dev/plugins/vprichar/claude-account-relay` redirects to `https://orca.dev/plugins/...`, which renders "404: This page could not be found." (HTTP 200). Not listed yet; recheck later. `orca.dev` is the canonical domain.
