import { realpathSync } from 'node:fs';
import { hostname } from 'node:os';
import { isSea } from 'node:sea';
import { join } from 'node:path';
import { ask, RemoteError, startAgent } from './agent/client.ts';
import { PROTOCOL, type LoginStep, type Request, type Results } from './agent/protocol.ts';
import { CLEAR_SECONDS, copySecret } from './clipboard.ts';
import { configDir, statePath } from './paths.ts';
import { prompt } from './prompt.ts';
import { serverOrigin } from './server.ts';
import { FileStorage } from './storage.ts';
import { install, isNewer, latestVersion } from './update.ts';

const config = () => new FileStorage(join(configDir(), 'config.json'));

/** Names come from shared records too: none of them may send control codes to the terminal. */
export const printable = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, '');

export async function request<R extends Request>(body: R): Promise<Results[R['op']]> {
    const result = await ask(body);
    if (result === undefined) throw new RemoteError('signed_out', 'The vault is locked. Run: ownpass unlock');

    return result;
}

/** An agent left over from before an update does not know newer requests, and would seem to be locked. */
export async function needCurrentAgent(): Promise<void> {
    const running = await ask({ op: 'status' });
    if (running && running.protocol < PROTOCOL) {
        throw new Error('The background process is from an older version. Run: ownpass logout, then ownpass unlock');
    }
}

export const warn = (warnings: string[]): void => {
    for (const warning of warnings) process.stderr.write(`Warning: ${printable(warning)}\n`);
};

/** Asks for a code until the server takes one. An empty answer asks for a new mail, where that is possible. */
async function code(question: string, send: (value: string) => Promise<LoginStep>, resend?: () => Promise<unknown>): Promise<LoginStep> {
    for (let tries = 0; ; tries++) {
        const value = (await prompt(question)).trim();
        if (value === '' && resend) {
            await resend();
            process.stderr.write('A new code is on its way.\n');
            continue;
        }
        try {
            return await send(value);
        } catch (e) {
            const wrong = e instanceof RemoteError && ['invalid_credentials', 'validation_failed'].includes(e.code);
            if (!wrong || tries >= 4) throw e;
            process.stderr.write('That code is not right.\n');
        }
    }
}

async function signIn(server: string, email: string): Promise<void> {
    await startAgent();
    const password = await prompt('Master password: ', true);
    let step: LoginStep = await request({ op: 'begin', server, email, password });
    while (step.kind !== 'done') {
        if (step.kind === 'mfa') {
            step = await code('Two-step code: ', (value) => request({ op: 'mfa', code: value }));
            continue;
        }
        if (step.kind === 'device' && step.knownDeviceId !== null) {
            // Registered before but never confirmed: ask for a new code, unless the server has forgotten the device.
            const deviceId: string = step.knownDeviceId;
            try {
                await request({ op: 'resendCode', deviceId });
                step = { kind: 'code', deviceId };
                continue;
            } catch (e) {
                if (!(e instanceof RemoteError) || e.code !== 'not_found') throw e;
            }
        }
        if (step.kind === 'device') {
            const suggested = `${hostname()} (command line)`;
            const name = (await prompt(`This is a new device. Its name [${suggested}]: `)).trim();
            step = await request({ op: 'registerDevice', name: name || suggested });
            continue;
        }
        const { deviceId } = step;
        step = await code(
            `Code mailed to ${email} (Enter sends a new one): `,
            (value) => request({ op: 'activate', deviceId, code: value }),
            () => request({ op: 'resendCode', deviceId }),
        );
    }
}

export async function login(options: { server?: string; email?: string }): Promise<void> {
    const stored = config();
    const server = serverOrigin(options.server ?? (await prompt(`Server${stored.getItem('server') ? ` [${stored.getItem('server')}]` : ''}: `) || (stored.getItem('server') ?? '')));
    const email = (options.email ?? (await prompt(`Email${stored.getItem('email') ? ` [${stored.getItem('email')}]` : ''}: `) || (stored.getItem('email') ?? ''))).trim().toLowerCase();
    await signIn(server, email);
    stored.setItem('server', server);
    stored.setItem('email', email);
    process.stderr.write(`Logged in to ${server} as ${email}. The vault is unlocked.\n`);
}

export async function unlock(options: { timeout?: string }): Promise<void> {
    const server = config().getItem('server');
    const email = config().getItem('email');
    if (!server || !email) throw new Error('Log in first: ownpass login');
    const minutes = options.timeout === undefined ? undefined : Number(options.timeout);
    if (minutes !== undefined && !(minutes > 0 && minutes <= 15)) throw new Error('The timeout is a number of minutes, at most 15.');

    const status = await ask({ op: 'status' });
    let state = status?.state ?? 'signed-out';
    if (state === 'locked') {
        try {
            await request({ op: 'unlock', password: await prompt('Master password: ', true) });
            state = 'unlocked';
        } catch (e) {
            if (!(e instanceof RemoteError) || e.code !== 'signed_out') throw e;
            state = 'signed-out';
        }
    }
    if (state === 'signed-out') await signIn(server, email);
    if (minutes !== undefined) await request({ op: 'timeout', minutes });
    const { minutes: after } = await request({ op: 'status' });
    process.stderr.write(`Unlocked. It locks after ${after} minutes without a command.\n`);
}

export async function lock(): Promise<void> {
    await ask({ op: 'lock' });
    process.stderr.write('Locked.\n');
}

export async function logout(options: { forget?: boolean }): Promise<void> {
    await ask({ op: 'logout' });
    const server = config().getItem('server');
    if (options.forget && server) {
        new FileStorage(statePath(server)).clear();
        config().clear();
        process.stderr.write('Logged out, and this device is forgotten here. Remove it in the web app too.\n');

        return;
    }
    process.stderr.write('Logged out.\n');
}

export async function status(): Promise<void> {
    const server = config().getItem('server');
    const running = await ask({ op: 'status' });
    const state = running?.state === 'unlocked' ? 'unlocked' : 'locked';
    process.stdout.write(server ? `${server}\n${config().getItem('email')}\n${state}\n` : 'not logged in\n');
}

export async function list(query: string | undefined): Promise<void> {
    const { entries, warnings } = await request({ op: 'list', query });
    warn(warnings);
    const rows = entries.map((e) => [printable(e.name), printable(e.type), printable(e.subtitle)] as const);
    const width = (column: 0 | 1) => Math.max(0, ...rows.map((row) => row[column].length));
    const [name, type] = [width(0), width(1)];
    for (const row of rows) process.stdout.write(`${row[0].padEnd(name)}  ${row[1].padEnd(type)}  ${row[2]}`.trimEnd() + '\n');
}

async function secret(query: string, field: string | undefined): Promise<Results['get']> {
    const found = await request({ op: 'get', query, field });
    warn(found.warnings);

    return found;
}

export async function copy(query: string, options: { field?: string }): Promise<void> {
    const found = await secret(query, options.field);
    copySecret(found.value);
    process.stderr.write(`Copied the ${found.field} of ${printable(found.name)}. The clipboard is cleared in ${CLEAR_SECONDS} seconds.\n`);
}

export async function get(query: string, options: { field?: string }): Promise<void> {
    const { value } = await secret(query, options.field);
    // Exactly the value: a pipe gets no added newline.
    process.stdout.write(process.stdout.isTTY ? `${value}\n` : value);
}

export async function selfUpdate(current: string, options: { check?: boolean }): Promise<void> {
    const latest = await latestVersion();
    if (!isNewer(latest, current)) {
        process.stderr.write(`${current} is the newest version.\n`);

        return;
    }
    if (options.check) {
        process.stderr.write(`Version ${latest} is out, this is ${current}. Run: ownpass self-update\n`);

        return;
    }
    if (!isSea()) throw new Error('This runs from the source code. Update it with git.');
    await install(latest, realpathSync(process.execPath));
    // The background process is still the old program, so it has to go.
    const running = await ask({ op: 'status' });
    await ask({ op: 'logout' });
    process.stderr.write(`Updated from ${current} to ${latest}.${running && running.state !== 'signed-out' ? ' Run: ownpass unlock' : ''}\n`);
}
