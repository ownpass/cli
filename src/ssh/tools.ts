import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { socketDir } from '../paths.ts';
import { normalizeKey } from './key.ts';

export type KeyType = 'ed25519' | 'ecdsa' | 'rsa';

/** ssh-keygen asks this for the new passphrase, and then to repeat it. */
const NEW_PASSPHRASE = `#!/bin/sh
printf '%s\\n' "$OWNPASS_PASSPHRASE"
`;

/**
 * ssh-add asks this for a passphrase. It answers once: ssh-add asks again after a wrong one, for as long as it gets an
 * answer. The passphrase is in the environment of that one process, not in the file.
 */
const ASKPASS = `#!/bin/sh
[ -n "$OWNPASS_PASSPHRASE" ] && [ ! -e "$0.asked" ] || exit 1
: > "$0.asked"
printf '%s\\n' "$OWNPASS_PASSPHRASE"
`;

/** A private folder in memory-backed storage, gone when the work is done. */
function withTemporaryDir<T>(work: (dir: string) => T): T {
    const dir = mkdtempSync(join(socketDir(), 'ssh-'));
    try {
        return work(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function run(program: string, args: string[], options: Parameters<typeof spawnSync>[2]) {
    const result = spawnSync(program, args, { ...options, encoding: 'utf8' });
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw new Error(`${program} is not installed. It comes with OpenSSH.`);
    if (result.error) throw result.error;

    return result as { status: number | null; stdout: string; stderr: string };
}

function needAgent(): void {
    if (!process.env.SSH_AUTH_SOCK) throw new Error('No ssh-agent is running here (SSH_AUTH_SOCK is not set). Start one with: eval "$(ssh-agent)"');
}

/** Hands a private key to the running ssh-agent through a pipe. A lifetime of 0 minutes means no limit. */
export function addToAgent(privateKey: string, options: { passphrase: string; minutes: number; confirm: boolean }): void {
    needAgent();
    withTemporaryDir((dir) => {
        const askpass = join(dir, 'askpass');
        writeFileSync(askpass, ASKPASS, { mode: 0o700 });
        const args = [...(options.minutes > 0 ? ['-t', String(options.minutes * 60)] : []), ...(options.confirm ? ['-c'] : []), '-'];
        const { status } = run('ssh-add', args, {
            input: normalizeKey(privateKey),
            stdio: ['pipe', 'ignore', 'inherit'],
            env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', OWNPASS_PASSPHRASE: options.passphrase },
        });
        if (status !== 0) throw new Error(`ssh-add did not take the key.${options.passphrase ? ' Is the passphrase right?' : ''}`);
    });
}

export function removeFromAgent(publicKey: string): void {
    needAgent();
    const { status } = run('ssh-add', ['-d', '-'], { input: `${publicKey}\n`, stdio: ['pipe', 'ignore', 'inherit'] });
    if (status !== 0) throw new Error('ssh-add did not remove the key. Was it loaded?');
}

/** The fingerprints of the keys the ssh-agent holds. Empty when there is no agent: listing works without one. */
export function loadedFingerprints(): Set<string> {
    if (!process.env.SSH_AUTH_SOCK) return new Set();
    const { status, stdout } = run('ssh-add', ['-l'], { stdio: ['ignore', 'pipe', 'ignore'] });

    return new Set(status === 0 ? stdout.match(/SHA256:[A-Za-z0-9+/]+/g) : []);
}

export interface GenerateOptions {
    type: KeyType;
    bits?: string;
    comment: string;
    passphrase: string;
}

export interface KeyPair {
    privateKey: string;
    publicKey: string;
    /** The fingerprint and randomart, in the words of ssh-keygen. */
    summary: string;
}

/** A new key pair. The passphrase reaches ssh-keygen through the askpass helper, so it is in no list of processes. */
export function generateKey({ type, bits, comment, passphrase }: GenerateOptions): KeyPair {
    return withTemporaryDir((dir) => {
        const file = join(dir, 'key');
        const askpass = join(dir, 'askpass');
        writeFileSync(askpass, NEW_PASSPHRASE, { mode: 0o700 });
        const args = ['-t', type, ...(bits === undefined ? [] : ['-b', bits]), '-C', comment, '-f', file];
        const { status, stdout } = run('ssh-keygen', args, {
            stdio: ['ignore', 'pipe', 'inherit'],
            env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', OWNPASS_PASSPHRASE: passphrase },
        });
        if (status !== 0) throw new Error('ssh-keygen did not make a key.');
        // What comes before names the temporary files.
        const at = stdout.indexOf('The key fingerprint is:');

        return {
            privateKey: readFileSync(file, 'utf8'),
            publicKey: readFileSync(`${file}.pub`, 'utf8').trim(),
            summary: at < 0 ? '' : stdout.slice(at),
        };
    });
}

/**
 * The public key that belongs to a private key, as ssh-keygen reads it. Null when it cannot: the passphrase is wrong or
 * missing, or the text is no key.
 */
export function readPublicKey(privateKey: string, passphrase: string): string | null {
    return withTemporaryDir((dir) => {
        const file = join(dir, 'key');
        const askpass = join(dir, 'askpass');
        writeFileSync(file, normalizeKey(privateKey), { mode: 0o600 });
        writeFileSync(askpass, ASKPASS, { mode: 0o700 });
        const { status, stdout } = run('ssh-keygen', ['-y', '-f', file], {
            stdio: ['ignore', 'pipe', 'ignore'],
            env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', OWNPASS_PASSPHRASE: passphrase },
        });

        return status === 0 ? stdout.trim() : null;
    });
}

/** The two files ssh-keygen would have written. */
export function writeKeyFiles(file: string, pair: KeyPair): void {
    // Removed first: writing over a file keeps its old permissions.
    for (const path of [file, `${file}.pub`]) rmSync(path, { force: true });
    writeFileSync(file, pair.privateKey, { mode: 0o600, flag: 'wx' });
    writeFileSync(`${file}.pub`, `${pair.publicKey}\n`, { mode: 0o644, flag: 'wx' });
}
