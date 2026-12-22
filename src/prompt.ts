import { createInterface, type Interface } from 'node:readline';
import { Writable } from 'node:stream';

let piped: AsyncIterator<string> | null = null;
let pipedReader: Interface | null = null;

/** Lets the program end: an open reader of piped input keeps it waiting. */
export function closePrompt(): void {
    pipedReader?.close();
    if (pipedReader) process.stdin.destroy();
}

/** Questions go to stderr, so that only the answer of a command is on stdout. Without a terminal, lines of stdin answer. */
export async function prompt(question: string, hidden = false): Promise<string> {
    if (!process.stdin.isTTY) {
        piped ??= (pipedReader = createInterface({ input: process.stdin }))[Symbol.asyncIterator]();
        process.stderr.write(question);
        const line = await piped.next();
        process.stderr.write('\n');
        if (line.done) throw new Error('There is nothing left to read on standard input.');

        return line.value;
    }

    let mute = false;
    const output = new Writable({
        write(chunk, _encoding, done) {
            if (!mute) process.stderr.write(chunk);
            done();
        },
    });
    const reader = createInterface({ input: process.stdin, output, terminal: true });
    try {
        return await new Promise<string>((resolve, reject) => {
            reader.once('SIGINT', () => reject(new Error('Cancelled.')));
            reader.question(question, resolve);
            mute = hidden;
        });
    } finally {
        reader.close();
        if (hidden) process.stderr.write('\n');
    }
}
