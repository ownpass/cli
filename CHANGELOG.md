# Changelog

All notable changes to the OwnPass command line client are listed here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-24

### Added

- `export` writes the vault to a JSON file, the same as the web app makes.
- `import` adds the items of an OwnPass, LastPass or Proton Pass export.
- `ssh import` saves existing key files in the vault: the files you name, or each key in `~/.ssh` that you confirm.
- The help text lists `version` and `help`.

## [0.4.0] - 2026-12-23

### Added

- `ssh list` shows the SSH keys in the vault and which of them the ssh-agent holds.
- `ssh add` puts a key in the running ssh-agent, for 60 minutes unless `--lifetime` says otherwise, and with `-c` to
  confirm every use.
- `ssh remove` takes a key out of the ssh-agent.
- `ssh generate` makes a key with the options and questions of `ssh-keygen` (`-t`, `-b`, `-C`, `-N`, `-f`), saves it
  and its passphrase in the vault and prints the public key. Files are written only with `-f`.

## [0.3.0] - 2026-12-23

### Changed

- A login starts with the website, then the username and the password, and has no one-time code field.
- A one-time code saved in a login before can still be read with `--field otp`.
- **Breaking:** `copy` puts a password or other field on the clipboard, which `get` did before.
- **Breaking:** `get` prints the value to standard output. The `--print` option is gone.

## [0.2.0] - 2026-12-22

### Added

- Log in and activate a device, with two-step verification.
- Unlock and lock a vault that a background process holds, locking after 15 minutes without a command.
- List items, and copy a password, one-time code or other field to the clipboard, cleared after 30 seconds.
- `self-update` installs the newest release.
- A standalone executable for Linux that does not need Node.

[Unreleased]: https://github.com/ownpass/cli/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/ownpass/cli/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/ownpass/cli/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/ownpass/cli/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/ownpass/cli/releases/tag/v0.2.0
