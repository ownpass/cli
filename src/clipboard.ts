import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { selfCommand } from './self.ts';

export const CLEAR_SECONDS = 30;

interface Tool {
    copy: string[][];
    paste: string[];
    clear: string[];
}

export function clipboardTool(env = process.env, platform = process.platform): Tool[] {
    if (platform === 'darwin') return [{ copy: [['pbcopy']], paste: ['pbpaste'], clear: ['pbcopy'] }];
    const wayland: Tool = {
        // --sensitive keeps the value out of clipboard histories. Older versions do not know it.
        copy: [['wl-copy', '--sensitive'], ['wl-copy']],
        paste: ['wl-paste', '--no-newline'],
        clear: ['wl-copy', '--clear'],
    };
    const xclip: Tool = { copy: [['xclip', '-selection', 'clipboard']], paste: ['xclip', '-selection', 'clipboard', '-o'], clear: ['xclip', '-selection', 'clipboard'] };

    return env.WAYLAND_DISPLAY ? [wayland, xclip] : [xclip];
}

// The copying tools stay running to serve the clipboard, so their output must not be a pipe we wait on.
const feed = (command: string[], input: string): boolean =>
    spawnSync(command[0] as string, command.slice(1), { input, stdio: ['pipe', 'ignore', 'ignore'] }).status === 0;

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Copies, and leaves a small process behind that clears the clipboard later if it still holds this value. */
export function copySecret(value: string): void {
    const copied = clipboardTool().some((tool) => tool.copy.some((command) => feed(command, value)));
    if (!copied) throw new Error('No clipboard tool works here (wl-clipboard or xclip). Use ownpass get to print instead.');

    const [command, ...args] = selfCommand('__clear-clipboard');
    const child = spawn(command as string, args, { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.stdin?.end(digest(value));
    child.unref();
}

export async function clearClipboardLater(): Promise<void> {
    let expected = '';
    for await (const chunk of process.stdin) expected += String(chunk);
    await sleep(CLEAR_SECONDS * 1000);
    for (const tool of clipboardTool()) {
        const [command, ...args] = tool.paste;
        const now = spawnSync(command as string, args, { encoding: 'utf8' });
        if (now.status === 0 && digest(now.stdout) === expected) feed(tool.clear, '');
    }
}
