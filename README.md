# Claude Code account relay for Orca

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An [Orca](https://www.onorca.dev) plugin that switches your **Claude Code** account when you hit a **usage limit** (weekly or 5-hour). When a chat shows the limit message, new chats move to your other managed Claude account, and you get a notice. It starts in dry-run mode and never types into your terminals.

> Community plugin. Not affiliated with, endorsed by or sponsored by Anthropic or Orca. "Claude" and "Orca" are used only to say what the plugin works with. It is a `trusted-worker` plugin: it runs its own code with your user's access. Read the source (small, in `src/`) before approving it.

## The problem

If you run Claude Code through Orca with two managed Claude accounts, hitting `You've hit your weekly limit · resets ...` means you have to notice it, open Orca's account settings and rotate to the other account by hand before starting the next chat. This plugin does that one step for you, with guard rails, and tells you what it did.

## Status and limitations (read first)

- Tested with simulated events and automated tests (`orca plugin test .`: a fake `orca` CLI and a mock host). It has **not yet been validated against a real Claude usage limit**.
- Only the **weekly** limit wording is confirmed. The 5-hour wording is assumed to be similar and was not captured.
- Real-world coverage is thin. Keep it in dry-run mode first and compare its notices with what you would have done.
- Orca does not say which account a chat was opened with. The plugin records the active account the first time it sees each terminal and treats that as the chat's account. Chats open before the plugin ran are assumed to be on the current active account. If that guess is wrong it may switch to an account that is also exhausted (the notice says so, and the 30-minute wait limits the damage).
- The reset time is shown as Claude wrote it but is not parsed. A weekly limit holds the exhausted account for 12 hours; other limits for 30 minutes, not until the real reset.
- Already running chats keep their account; only new chats use the new one.
- Remote (SSH) terminals and terminals of unknown host: notice only.
- Only the English Claude Code notice (`You've hit your ... limit`) is detected.

Feedback from people with real limits is the most useful contribution right now: see [Contributing](#contributing).

## How it works

```mermaid
flowchart LR
  A[Claude Code chat shows the limit message] --> B[Plugin reads the last 15 terminal lines]
  B --> C{Safe to switch?}
  C -- no --> D[Notice only, with the reason]
  C -- yes, dry run --> E[Notice: would have switched to X]
  C -- yes, enabled --> F[orca account select] --> G[Verify the active account] --> H[Notice]
```

1. On `agent.status.changed` (any state except `working`) it reads the last 15 lines of that terminal and looks for the
   usage-limit notice at the start of a line (quotes and bullets that merely mention it are ignored).
2. It runs `orca account list --json` and decides with pure rules (`src/decide.ts`). It switches only if ALL hold:
   - The two relay accounts are known. With no settings, Orca must list **exactly two** managed Claude accounts: those two
     are the relay pair. Otherwise it only notifies, and says why. With `accountA` and `accountB` (account IDs) set, only
     that pair is used, whatever else is listed.
   - The active account and the account that ran out are both in the pair, and the exhausted one is the active one.
   - The terminal runs on this machine (`executionHostId` is `local` in `orca terminal list`). Remote or unknown: notice only.
   - No optional lock is held (see `lockPath`).
   - At least 30 minutes have passed since the last switch.
   - The other account did not run out recently (a weekly limit holds it for 12 hours), so it never bounces back and forth.
   - The `enabled` setting is on. Off = dry run: it logs and notifies "Would have switched to X" and changes nothing.
3. After `account select` it lists accounts again and checks that the active one is the expected one; otherwise it reports a failure.
4. Each decision is logged (`orca plugin logs <plugin-key>`) and stored in the plugin's own storage (last 50).

Accounts are always matched by **ID**, never by email, because two accounts can share an email.
The plugin refuses to select any ID outside the pair, whatever its inputs.

## Install

Requires an Orca version with plugin support (`>=1.4.248`).

```sh
orca plugin install vprichar/claude-account-relay            # newest vX.Y.Z tag; use vprichar/claude-account-relay@v0.4.0 to pin
```

Orca shows the permissions and a fingerprint and asks you to re-run with `--approve <fingerprint>`.
For development: `orca plugin dev load .`.

## Turn on / off

It ships **off** (dry run). In Orca: Settings, Plugins, Account relay for Claude, then switch on "Switch accounts for real".
Switching it off returns to dry run. Watch a few dry-run notices first to confirm it would pick the right account.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | off | Off = dry run (notify only). On = really switch. |
| `accountA`, `accountB` | empty | Account IDs (from `orca account list`) to pin the pair. Needed only when Orca lists more than two managed Claude accounts. Set both or neither. |
| `language` | `en` | Notice language: `en` or `es`. |
| `lockPath` | empty | Optional. Empty = no lock check. If set, a directory holding a `pid` file: while that process is alive, accounts are not switched. A coordination hook for an autonomous process of your own that must not have its account changed mid-run. A lock whose pid cannot be read counts as held. |
| `orcaPath` | empty | Path to the `orca` CLI. Empty = the one inside Orca.app (`/Applications/Orca.app/Contents/Resources/bin/orca`). |
| `cooldownSeconds` | 600 | Seconds before the same notice in the same terminal is handled again. |

## Safety

- Dry run by default: with `enabled` off it only logs and notifies "Would have switched to X".
- Allow-list: it switches only between the two relay accounts and refuses to select any other ID, whatever its inputs.
- Anti-loop: at least 30 minutes between switches, and an account that just ran out is not switched back to for 12 hours (weekly limit).
- It does **not** touch the keychain, `~/.claude*` or any credentials, never logs in or out, and never types into terminals.
- It only runs `orca account list`, `orca account select` and `orca terminal list`.
- No network access, no telemetry, no data collection.

## Permissions it asks for, and why

- `agent:read`: to be told when an agent changes status.
- `terminal:read`: to read the last lines of that terminal and find the limit notice.
- `notifications:show`: to show the on-screen notice.
- `settings:own`: to read its own settings.
- `storage:own`: to remember which account was active when each terminal was first seen, the last switch time, which accounts ran out, and the last 50 decisions.

## Test

```sh
orca plugin validate .
orca plugin test .        # decision rules, lock, CLI parsing and the whole worker with a fake `orca`
```

## Uninstall

```sh
orca plugin uninstall vprichar.claude-account-relay   # key = <repo owner>.<plugin id>; see `orca plugin list`
orca plugin dev unload <path>             # development folder (the folder stays on disk)
```

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Reports from real usage-limit events (the exact message text, with anything private removed) are especially useful. Security reports: see [SECURITY.md](SECURITY.md).

## License

MIT, see `LICENSE`.
