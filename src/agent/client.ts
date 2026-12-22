import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { socketPath } from '../paths.ts';
import { selfCommand } from '../self.ts';
import { PROTOCOL, type Request, type Response, type Results } from './protocol.ts';

export class RemoteError extends Error {
    constructor(readonly code: string, message: string) {
        super(message);
    }
}

/** Resolves null when no agent listens. */
function exchange(request: Request): Promise<Response | null> {
    return new Promise((resolve, reject) => {
        let received = '';
        const socket = connect(socketPath(), () => socket.write(`${JSON.stringify(request)}\n`));
        socket.setEncoding('utf8');
        socket.on('data', (chunk: string) => { received += chunk; });
        socket.on('end', () => (received ? resolve(JSON.parse(received) as Response) : reject(new Error('The agent stopped without answering.'))));
        socket.on('error', (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? resolve(null) : reject(e)));
    });
}

function unwrap<R extends Request>(response: Response): Results[R['op']] {
    if (!response.ok) throw new RemoteError(response.code, response.message);

    return response.result as Results[R['op']];
}

/** Asks a running agent. Undefined when there is none: null is the answer of requests that return nothing. */
export async function ask<R extends Request>(request: R): Promise<Results[R['op']] | undefined> {
    const response = await exchange(request);

    return response === null ? undefined : unwrap<R>(response);
}

/** Starts the agent when there is none, and waits until it listens. */
export async function startAgent(): Promise<void> {
    const running = await ask({ op: 'status' });
    if (running) {
        if (running.protocol === PROTOCOL) return;
        await ask({ op: 'logout' });
    }
    const [command, ...args] = selfCommand('__agent');
    spawn(command as string, args, { detached: true, stdio: 'ignore' }).unref();
    for (let tries = 0; tries < 100; tries++) {
        await sleep(50);
        if (await ask({ op: 'status' })) return;
    }

    throw new Error('The agent did not start.');
}
