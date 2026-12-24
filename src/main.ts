import { parseArgs } from 'node:util';
import { runAgent } from './agent/server.ts';
import { clearClipboardLater } from './clipboard.ts';
import { copy, get, list, lock, login, logout, selfUpdate, status, unlock } from './commands.ts';
import manifest from '../package.json' with { type: 'json' };
import { closePrompt } from './prompt.ts';
import { exportVault, importVault } from './transfer.ts';
import { sshAdd, sshGenerate, sshImport, sshList, sshRemove } from './ssh/commands.ts';

const VERSION = manifest.version;

const USAGE = `OwnPass ${VERSION}

  ownpass login [--server URL] [--email ADDRESS]   log in and activate this device
  ownpass unlock [--timeout MINUTES]               unlock the vault (locks after 15 minutes without a command)
  ownpass list [TEXT]                              list items
  ownpass copy NAME [--field FIELD]                copy a password, or another field, to the clipboard
  ownpass get NAME [--field FIELD]                 print it to standard output, for scripts
  ownpass export [FILE]                            write the vault to a file, readable by you only (-: standard output)
  ownpass import FILE [--yes]                      add the items of an OwnPass, LastPass or Proton Pass export
  ownpass ssh list [TEXT]                          list SSH keys, and which are in the ssh-agent
  ownpass ssh add NAME [--lifetime MINUTES] [-c]   put a key in the ssh-agent, for 60 minutes (0: no limit);
                                                   -c makes the agent ask before every use
  ownpass ssh remove NAME                          take a key out of the ssh-agent
  ownpass ssh generate NAME [-t ed25519|ecdsa|rsa] [-b BITS] [-C COMMENT] [-N PASSPHRASE] [-f FILE] [--host TEXT]
                                                   make a key as ssh-keygen does, and save it in the vault;
                                                   -f writes it to files too
  ownpass ssh import [FILE...] [--name NAME] [--host TEXT] [-N PASSPHRASE]
                                                   save key files in the vault; without a file, every key in
                                                   ~/.ssh is offered
  ownpass lock                                     lock the vault
  ownpass logout [--forget]                        end the session; --forget also forgets this device
  ownpass status                                   show the server, account and lock state
  ownpass self-update [--check]                    install the newest release
  ownpass version                                  print the version
  ownpass help                                     show this text
`;

async function main(argv: string[]): Promise<void> {
    const [command, ...rest] = argv;
    // Started by the program itself.
    if (command === '__agent') return runAgent();
    if (command === '__clear-clipboard') return clearClipboardLater();

    // Its own options: -t and -f mean what they mean to ssh-keygen.
    if (command === 'ssh' && rest[0] === 'generate') return generate(rest.slice(1));

    if (command === 'ssh' && rest[0] === 'import') return importKeys(rest.slice(1));

    const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
            server: { type: 'string' }, email: { type: 'string' }, timeout: { type: 'string' },
            field: { type: 'string', short: 'f' }, forget: { type: 'boolean' }, check: { type: 'boolean' }, yes: { type: 'boolean', short: 'y' },
            lifetime: { type: 'string', short: 't' }, confirm: { type: 'boolean', short: 'c' },
        },
    });
    const text = positionals.join(' ');

    switch (command) {
        case 'login': return login(values);
        case 'unlock': return unlock(values);
        case 'lock': return lock();
        case 'logout': return logout(values);
        case 'status': return status();
        case 'self-update': return selfUpdate(VERSION, values);
        case 'list': return list(text || undefined);
        case 'copy': case 'get':
            if (!text) throw new Error(`Which item? ownpass ${command} NAME`);

            return command === 'copy' ? copy(text, values) : get(text, values);
        case 'export': return exportVault(text || undefined);
        case 'import':
            if (!text) throw new Error('Which file? ownpass import FILE');

            return importVault(text, values);
        case 'ssh': return ssh(positionals, values);
        case '--version': case 'version':
            process.stdout.write(`${VERSION}\n`);

            return;
        case undefined: case 'help': case '--help': case '-h':
            process.stdout.write(USAGE);

            return;
        default:
            throw new Error(`Unknown command "${command}". See: ownpass help`);
    }
}

async function generate(args: string[]): Promise<void> {
    const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
            type: { type: 'string', short: 't' }, bits: { type: 'string', short: 'b' }, comment: { type: 'string', short: 'C' },
            passphrase: { type: 'string', short: 'N' }, file: { type: 'string', short: 'f' }, host: { type: 'string' },
        },
    });
    const name = positionals.join(' ');
    if (!name) throw new Error('Which key? ownpass ssh generate NAME');

    return sshGenerate(name, values);
}

async function importKeys(args: string[]): Promise<void> {
    const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { name: { type: 'string' }, host: { type: 'string' }, passphrase: { type: 'string', short: 'N' } },
    });

    return sshImport(positionals, values);
}

async function ssh(positionals: string[], options: Parameters<typeof sshAdd>[1]): Promise<void> {
    const [command, ...words] = positionals;
    const name = words.join(' ');
    if (command === 'list') return sshList(name || undefined);
    if (command !== 'add' && command !== 'remove') {
        throw new Error('Use ownpass ssh list, add, remove, generate or import. See: ownpass help');
    }
    if (!name) throw new Error(`Which key? ownpass ssh ${command} NAME`);

    return command === 'add' ? sshAdd(name, options) : sshRemove(name);
}

main(process.argv.slice(2))
    .catch((e: unknown) => {
        process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
        process.exitCode = 1;
    })
    .finally(closePrompt);
