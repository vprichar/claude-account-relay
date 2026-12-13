# Changelog

## 0.4.0

- Generic release: English by default (Spanish notices via the `language` setting).
- Relay accounts are discovered from Orca; pin them with `accountA` / `accountB` when more than two are listed.
- Dry run by default; allow-list of the two relay accounts; 30-minute minimum between switches; 12-hour hold after a weekly limit.
- Notice only for remote or unknown-host terminals.
- Status: tested with simulated events and automated tests; not yet validated against a real Claude usage limit.
