import { parseArgs } from 'node:util';
import { runAgent } from './agent/server.ts';
import { clearClipboardLater } from './clipboard.ts';
import { copy, get, list, lock, login, logout, selfUpdate, status, unlock } from './commands.ts';
import manifest from '../package.json' with { type: 'json' };
import { closePrompt } from './prompt.ts';

const VERSION = manifest.version;

const USAGE = `OwnPass ${VERSION}

  ownpass login [--server URL] [--email ADDRESS]   log in and activate this device
  ownpass unlock [--timeout MINUTES]               unlock the vault (locks after 15 minutes without a command)
  ownpass list [TEXT]                              list items
  ownpass copy NAME [--field FIELD]                copy a password, or another field, to the clipboard
  ownpass get NAME [--field FIELD]                 print it to standard output, for scripts
  ownpass lock                                     lock the vault
  ownpass logout [--forget]                        end the session; --forget also forgets this device
  ownpass status                                   show the server, account and lock state
  ownpass self-update [--check]                    install the newest release
`;

async function main(argv: string[]): Promise<void> {
    const [command, ...rest] = argv;
    // Started by the program itself.
    if (command === '__agent') return runAgent();
    if (command === '__clear-clipboard') return clearClipboardLater();

    const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
            server: { type: 'string' }, email: { type: 'string' }, timeout: { type: 'string' },
            field: { type: 'string', short: 'f' }, forget: { type: 'boolean' }, check: { type: 'boolean' },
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

main(process.argv.slice(2))
    .catch((e: unknown) => {
        process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
        process.exitCode = 1;
    })
    .finally(closePrompt);
