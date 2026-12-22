import { rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { ApiError } from '@ownpass/web-core/api/client';
import { socketPath, statePath } from '../paths.ts';
import { FileStorage } from '../storage.ts';
import type { Request, Response } from './protocol.ts';
import { AgentError, AgentService } from './service.ts';

/** How long an agent without a session stays around, to let a login that is waiting for a mailed code finish. */
const IDLE_MS = 15 * 60_000;
const MAX_REQUEST = 64 * 1024;

function failure(e: unknown): Response {
    if (e instanceof AgentError) return { ok: false, code: e.code, message: e.message };
    if (e instanceof ApiError && e.code === 'client_disabled') {
        return { ok: false, code: e.code, message: 'This server does not accept the command line client. It is too old for it, or an administrator switched it off.' };
    }
    if (e instanceof ApiError) return { ok: false, code: e.code, message: e.message };
    // fetch throws a TypeError with the real reason tucked away in its cause.
    if (e instanceof TypeError && e.cause instanceof Error) return { ok: false, code: 'network', message: `The server did not answer: ${e.cause.message}` };

    return { ok: false, code: 'error', message: e instanceof Error ? e.message : String(e) };
}

const answers = (path: string) => new Promise<boolean>((resolve) => {
    const socket = connect(path, () => { socket.destroy(); resolve(true); });
    socket.on('error', () => resolve(false));
});

/** The background process: one request per connection, as a line of JSON, answered the same way. */
export async function runAgent(): Promise<void> {
    const path = socketPath();
    if (await answers(path)) return;
    rmSync(path, { force: true });

    const service = new AgentService({ storage: (server) => new FileStorage(statePath(server)) });
    let idleSince = Date.now();
    // Requests are taken one at a time: the login and the vault are not made for two at once.
    let queue: Promise<unknown> = Promise.resolve();

    const server = createServer((socket) => {
        let received = '';
        socket.on('error', () => socket.destroy());
        socket.setEncoding('utf8');
        socket.on('data', (chunk: string) => {
            received += chunk;
            if (received.length > MAX_REQUEST) return void socket.destroy();
            const end = received.indexOf('\n');
            if (end < 0) return;
            const line = received.slice(0, end);
            received = '';
            queue = queue.then(async () => {
                let response: Response;
                let stop = false;
                try {
                    const request = JSON.parse(line) as Request;
                    response = { ok: true, result: await service.handle(request) };
                    stop = request.op === 'logout';
                } catch (e) {
                    response = failure(e);
                }
                idleSince = Date.now();
                socket.end(`${JSON.stringify(response)}\n`, () => { if (stop) process.exit(0); });
            });
        });
    });

    setInterval(() => {
        service.expire();
        void service.handle({ op: 'status' }).then((status) => {
            if (status.state === 'signed-out' && Date.now() - idleSince >= IDLE_MS) process.exit(0);
        });
    }, 5_000);

    const stop = () => { rmSync(path, { force: true }); process.exit(0); };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    process.on('exit', () => rmSync(path, { force: true }));

    // The socket is made while listen() runs. Restoring the mask matters: folders made later need their execute bit.
    const mask = process.umask(0o177);
    server.listen(path);
    process.umask(mask);
}
