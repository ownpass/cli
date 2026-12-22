# OwnPass command line client

For developers and administrators: reach your vault from a terminal. It uses the same code as the web app and the
extension ([web-core](https://github.com/ownpass/web-core)) and ships as one executable that does not need Node.
Linux for now; macOS and Windows will follow.

## Install

    curl -fL -o ownpass https://github.com/ownpass/cli/releases/latest/download/ownpass-linux-x64
    install -m 755 ownpass ~/.local/bin/ownpass

Later, `ownpass self-update` installs a newer release (`--check` only looks). It compares the download with the
checksum of the release. That catches a damaged download, but not a release that somebody with access to the GitHub
repository replaced: releases are not signed yet.

## Use it

    ownpass login --server vault.example.com --email you@example.com
    ownpass list github
    ownpass copy github                # the password, on the clipboard for 30 seconds
    ownpass copy github --field otp    # the current one-time code
    ownpass get github                 # to standard output, for scripts
    ownpass lock
    ownpass unlock --timeout 5
    ownpass logout                     # --forget also forgets this device

`NAME` is an item's name, a part of it that matches one item only, or its id. Questions are asked on standard error;
without a terminal they are answered by lines of standard input.

The server has to know the client `cli` (server releases after 0.1.1). Copying needs `wl-clipboard` or `xclip`.

## How the vault is kept

`login` and `unlock` start a background process that holds the vault key in memory. Commands talk to it over a socket
in `$XDG_RUNTIME_DIR/ownpass` that only your user can open. It locks after 15 minutes without a command; while locked,
the password alone unlocks it. After a reboot or `logout` you log in again, with your second factor if you have one.

On disk (mode 0600) are only the server address and email (`~/.config/ownpass`), and per server the device token,
pinned keys and record revisions (`~/.local/share/ownpass`). Never the password, a key or a session token. There is no
offline copy of the vault.

## Develop

    npm ci
    npm run typecheck && npm test && npm run build    # dist/ownpass

Or in Docker, without installing anything:

    docker build -t ownpass-cli . && docker run --rm -v "$PWD/dist:/out" ownpass-cli cp dist/ownpass /out/

### Releasing

Change the version in `package.json` (and the lock file: `npm version 1.2.3 --no-git-tag-version` does both), commit,
then tag and push: `git tag v1.2.3 && git push origin master v1.2.3`. CI builds and publishes the release.

## Not there yet

`ssh add` (load a stored key into ssh-agent) and `ssh generate`.

## Licence

Not open source. For now all rights are reserved, see [LICENSE.md](LICENSE.md). A final licence will follow.
