# Contributing

Thanks for helping. This is a small plugin; keep changes small and tested.

- Open an issue first for anything beyond a small fix.
- `orca plugin validate .` and `orca plugin test .` must pass.
- Decision rules live in `src/decide.ts` and are pure functions: add a test with every rule change.
- Do not add network access, telemetry, credential access or anything that types into terminals.
- Bump `version` in `orca-plugin.json` and add a line to `CHANGELOG.md` for any user-visible change.

The most valuable contribution today is a report from a real Claude Code usage-limit event: the exact message text (remove anything private), which limit it was (weekly or 5-hour), and what the plugin logged.
