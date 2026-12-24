import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { needCurrentAgent, printable, request, warn } from '../commands.ts';
import { prompt } from '../prompt.ts';
import { fingerprint, inspectKey, normalizeKey } from './key.ts';
import { addToAgent, generateKey, loadedFingerprints, readPublicKey, removeFromAgent, writeKeyFiles } from './tools.ts';

export const DEFAULT_LIFETIME = 60;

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

export interface ImportFlags {
    name?: string;
    host?: string;
    passphrase?: string;
}

const PRIVATE_KEY = /^-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/m;

/** The text of a private key file, or null for any other file. */
function privateKeyIn(file: string): string | null {
    const stats = statSync(file);
    // No key is this big, and a socket or a folder cannot be read.
    if (!stats.isFile() || stats.size > 64 * 1024) return null;
    const text = readFileSync(file, 'utf8');

    return PRIVATE_KEY.test(text) ? normalizeKey(text) : null;
}

/** The private keys in ~/.ssh, whatever they are called. */
function localKeys(): string[] {
    const dir = join(homedir(), '.ssh');
    if (!existsSync(dir)) return [];

    return readdirSync(dir).sort().map((entry) => join(dir, entry)).filter((file) => {
        try {
            return privateKeyIn(file) !== null;
        } catch {
            // A link to nothing, or a file of another user.
            return false;
        }
    });
}

/** The first two words of a public key: what it is without its comment. */
const bare = (publicKey: string): string => publicKey.split(' ').slice(0, 2).join(' ');

/** The line of the .pub file, when it belongs to this key: it has the comment. */
function withComment(file: string, publicKey: string): string {
    const path = `${file}.pub`;
    const line = existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
    if (!publicKey) return line;

    return bare(line) === bare(publicKey) ? line : publicKey;
}

/** The passphrase to save with an encrypted key, and the public key it opens. An empty one saves none. */
async function unlockKey(file: string, privateKey: string, given: string | undefined): Promise<{ passphrase: string; publicKey: string }> {
    const { encrypted, publicKey } = inspectKey(privateKey);
    if (!encrypted) return { passphrase: '', publicKey: publicKey ?? readPublicKey(privateKey, '') ?? '' };
    for (let tries = 0; tries < 3; tries++) {
        const passphrase = given ?? await prompt(`Passphrase of ${file} (empty: do not save it): `, true);
        if (passphrase === '') break;
        const opened = readPublicKey(privateKey, passphrase);
        if (opened !== null) return { passphrase, publicKey: opened };
        if (given !== undefined) throw new Error(`That is not the passphrase of ${file}.`);
        process.stderr.write('That passphrase is not right.\n');
    }

    return { passphrase: '', publicKey: publicKey ?? '' };
}

/**
 * Saves key files in the vault. Without a file it offers every private key in ~/.ssh, one at a time. The files stay
 * where they are.
 */
export async function sshImport(files: string[], options: ImportFlags): Promise<void> {
    if (files.length !== 1 && (options.name !== undefined || options.host !== undefined || options.passphrase !== undefined)) {
        throw new Error('--name, --host and -N go with one file.');
    }
    await needCurrentAgent();
    // Asked first, so that a locked vault is told before any question.
    const { keys, warnings } = await request({ op: 'sshKeys' });
    warn(warnings);
    const names = new Set(keys.map((k) => k.name.toLowerCase()));
    const saved = new Map(keys.flatMap((k) => (k.publicKey ? [[bare(k.publicKey), k.name] as const] : [])));
    const offered = files.length === 0;
    const found = offered ? localKeys() : files;
    if (found.length === 0) throw new Error('There are no private keys in ~/.ssh. Name a file: ownpass ssh import FILE');

    for (const file of found) {
        const privateKey = privateKeyIn(file);
        if (privateKey === null) throw new Error(`${file} is not a private key.`);
        const name = options.name ?? basename(file);
        // Checked before any question, where the file says enough.
        const known = inspectKey(privateKey).publicKey ?? withComment(file, '');
        const twin = saved.get(bare(known));
        if (twin !== undefined) {
            process.stderr.write(`Skipped ${file}: this key is already in your vault as ${printable(twin)}.\n`);
            continue;
        }
        if (names.has(name.toLowerCase())) {
            process.stderr.write(`Skipped ${file}: there is already an SSH key called "${printable(name)}". Use --name.\n`);
            continue;
        }
        if (offered && (await prompt(`Save ${file} as "${printable(name)}"? (y/N) `)).trim().toLowerCase() !== 'y') continue;

        const { passphrase, publicKey } = await unlockKey(file, privateKey, options.passphrase);
        const line = withComment(file, publicKey);
        const created = await request({ op: 'createSshKey', name, privateKey, publicKey: line, passphrase, host: options.host ?? '' });
        warn(created.warnings);
        names.add(name.toLowerCase());
        if (line) saved.set(bare(line), name);
        process.stderr.write(`Saved ${printable(name)} in your vault${passphrase ? ', with its passphrase' : ''}.\n`);
    }
}
