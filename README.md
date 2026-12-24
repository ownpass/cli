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
    ownpass ssh add deploy             # the key, in your ssh-agent for an hour
    ownpass lock
    ownpass unlock --timeout 5
    ownpass logout                     # --forget also forgets this device

`NAME` is an item's name, a part of it that matches one item only, or its id. Questions are asked on standard error;
without a terminal they are answered by lines of standard input.

The server has to know the client `cli` (server releases after 0.1.1). Copying needs `wl-clipboard` or `xclip`.

## Export and import

    ownpass export                             # ownpass-export-DATE.json in this folder
    ownpass export ~/backup.json
    ownpass import lastpass_export.csv         # shows what it will add, then asks
    ownpass import proton.zip --yes            # for scripts

`export` asks for the master password again and writes the same file as the web app. It holds the vault's entries with
every secret in plain text: keep it somewhere safe or delete it when you are done. It is made readable by you only, and
an existing file is not overwritten. With `-` it goes to standard output, for example to encrypt it right away:
`ownpass export - | age -p > vault.age`. When some records cannot be read, the file is still made, with a warning and
exit status 1.

`import` takes an export from OwnPass, LastPass (CSV) or Proton Pass (ZIP, JSON or CSV without a password). Items that
are in the vault already are skipped, so running it again adds only what is still missing.

## SSH keys

These work on the vault's items of the type "SSH key", and need OpenSSH (`ssh-add`, `ssh-keygen`).

    ownpass ssh generate deploy --host web01     # make a key, save it, print the public key
    ownpass ssh list                             # keys with fingerprints, and which are loaded
    ownpass ssh add deploy                       # into the running ssh-agent for 60 minutes
    ownpass ssh add deploy --lifetime 0 -c       # no time limit, but the agent asks before every use
    ownpass ssh remove deploy
    ownpass ssh import                           # offers every private key in ~/.ssh, one at a time
    ownpass ssh import ~/.ssh/id_rsa --name laptop --host web01

`add` passes the private key to your `ssh-agent` through a pipe; it is not written to disk. A passphrase stored with the
key is used, and otherwise asked for. Once a key is in the `ssh-agent` it is that agent's: `ownpass lock` and `logout` do
not remove it, the lifetime or `ssh remove` does. Some agents (such as the one of GNOME Keyring) may not honour a
lifetime or `-c`.

`import` saves the private key, its public key and, if you type it, its passphrase. The passphrase is checked first;
leave it empty to keep it out of the vault. A key or a name that is in the vault already is skipped. The files are not
changed or removed.

`generate` behaves like `ssh-keygen`: `-t`, `-b`, `-C` and `-N` mean the same, it asks twice for a passphrase (empty for
none) and shows the fingerprint and randomart. The key and its passphrase are saved in the vault instead of `~/.ssh`;
name a file with `-f` to get the key and `.pub` files too. In between, `ssh-keygen` writes to a private folder in
`$XDG_RUNTIME_DIR`, which is removed right after.

    ownpass ssh generate laptop -t rsa -b 4096 -C ann@laptop -f ~/.ssh/id_rsa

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

## Licence

Not open source. For now all rights are reserved, see [LICENSE.md](LICENSE.md). A final licence will follow.
