import { existsSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { PROTOCOL } from '../agent/protocol.ts';
import { ask } from '../agent/client.ts';
import { printable, request, warn } from '../commands.ts';
import { prompt } from '../prompt.ts';
import { fingerprint, inspectKey } from './key.ts';
import { addToAgent, generateKey, loadedFingerprints, removeFromAgent, writeKeyFiles } from './tools.ts';

export const DEFAULT_LIFETIME = 60;

/** An agent left over from before an update does not know the SSH requests, and would seem to be locked. */
async function needCurrentAgent(): Promise<void> {
    const running = await ask({ op: 'status' });
    if (running && running.protocol < PROTOCOL) {
        throw new Error('The background process is from an older version. Run: ownpass logout, then ownpass unlock');
    }
}

async function key(query: string) {
    await needCurrentAgent();
    const found = await request({ op: 'sshKey', query });
    warn(found.warnings);

    return found;
}

export async function sshList(query: string | undefined): Promise<void> {
    await needCurrentAgent();
    const { keys, warnings } = await request({ op: 'sshKeys', query });
    warn(warnings);
    const loaded = loadedFingerprints();
    const rows = keys.map((k) => {
        const print = k.publicKey ? fingerprint(k.publicKey) : '';

        return [printable(k.name), k.publicKey?.split(' ')[0] ?? '', print, loaded.has(print) ? 'loaded' : '', printable(k.host)];
    });
    const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] as string).length)));
    for (const row of rows) process.stdout.write(`${row.map((cell, column) => cell.padEnd(widths[column] as number)).join('  ').trimEnd()}\n`);
}

export async function sshAdd(query: string, options: { lifetime?: string; confirm?: boolean }): Promise<void> {
    const minutes = options.lifetime === undefined ? DEFAULT_LIFETIME : Number(options.lifetime);
    if (!(Number.isInteger(minutes) && minutes >= 0) || options.lifetime === '') {
        throw new Error('The lifetime is a whole number of minutes, or 0 for no limit.');
    }
    const found = await key(query);
    let { passphrase } = found;
    if (!passphrase && inspectKey(found.privateKey).encrypted) passphrase = await prompt(`Passphrase of ${printable(found.name)}: `, true);
    addToAgent(found.privateKey, { passphrase, minutes, confirm: options.confirm === true });
    const until = minutes > 0 ? `for ${minutes} minutes` : 'until you remove it or the ssh-agent stops';
    process.stderr.write(`Added ${printable(found.name)} to the ssh-agent ${until}.\n`);
}

export async function sshRemove(query: string): Promise<void> {
    const found = await key(query);
    if (!found.publicKey) throw new Error(`"${printable(found.name)}" has no public key, so the ssh-agent cannot be told which one it is.`);
    removeFromAgent(found.publicKey);
    process.stderr.write(`Removed ${printable(found.name)} from the ssh-agent.\n`);
}

export interface GenerateFlags {
    type?: string;
    bits?: string;
    comment?: string;
    passphrase?: string;
    file?: string;
    host?: string;
}

async function newPassphrase(): Promise<string> {
    for (;;) {
        const first = await prompt('Enter passphrase (empty for no passphrase): ', true);
        if (first === await prompt('Enter same passphrase again: ', true)) return first;
        process.stderr.write('Passphrases do not match.  Try again.\n');
    }
}

/** Like ssh-keygen, but the key goes into the vault. It is written to disk only when a file is named. */
export async function sshGenerate(name: string, options: GenerateFlags): Promise<void> {
    const type = options.type ?? 'ed25519';
    if (type !== 'ed25519' && type !== 'ecdsa' && type !== 'rsa') throw new Error('The type is ed25519, ecdsa or rsa.');
    await needCurrentAgent();
    // Asked first, so that a locked vault or a taken name is told before any question.
    const { keys } = await request({ op: 'sshKeys' });
    if (keys.some((k) => k.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already an SSH key called "${printable(name)}".`);
    const { file } = options;
    if (file !== undefined && (existsSync(file) || existsSync(`${file}.pub`))) {
        const answer = await prompt(`${file} already exists.\nOverwrite (y/n)? `);
        if (answer.trim().toLowerCase() !== 'y') return;
    }
    const passphrase = options.passphrase ?? await newPassphrase();
    const comment = options.comment ?? `${userInfo().username}@${hostname()}`;
    const pair = generateKey({ type, bits: options.bits, comment, passphrase });
    const { warnings } = await request({
        op: 'createSshKey', name, privateKey: pair.privateKey, publicKey: pair.publicKey, passphrase, host: options.host ?? '',
    });
    warn(warnings);
    if (file !== undefined) {
        writeKeyFiles(file, pair);
        process.stderr.write(`Your identification has been saved in ${file}\nYour public key has been saved in ${file}.pub\n`);
    }
    process.stderr.write(`${pair.summary}Saved ${printable(name)} in your vault${passphrase ? ', with its passphrase' : ''}. Its public key:\n`);
    process.stdout.write(`${pair.publicKey}\n`);
}
