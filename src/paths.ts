import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const configDir = (env = process.env): string => join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'ownpass');

export const dataDir = (env = process.env): string => join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'ownpass');

/** One file of state per server, so that nothing learned from one server is ever sent to another. */
export const statePath = (origin: string, env = process.env): string =>
    join(dataDir(env), `state-${origin.replace(/[^a-z0-9.-]+/gi, '_')}.json`);

/**
 * The folder of the agent's socket. Who can open the socket can read the vault, so the folder has to be ours and closed
 * to everybody else. Somebody else could have made it first in a shared temporary folder.
 */
export function socketDir(env = process.env): string {
    const dir = env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, 'ownpass') : join(tmpdir(), `ownpass-${process.getuid?.()}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.uid !== process.getuid?.()) throw new Error(`${dir} is not a folder of yours. Remove it and try again.`);
    if ((stat.mode & 0o077) !== 0) chmodSync(dir, 0o700);

    return dir;
}

export const socketPath = (env = process.env): string => join(socketDir(env), 'agent.sock');
