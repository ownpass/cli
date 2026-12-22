import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The part of the browser's Storage that web-core needs, kept in a file only its owner can read. */
export class FileStorage {
    constructor(private readonly path: string) {}

    getItem(key: string): string | null {
        return this.read()[key] ?? null;
    }

    setItem(key: string, value: string): void {
        this.write({ ...this.read(), [key]: value });
    }

    removeItem(key: string): void {
        const { [key]: _gone, ...rest } = this.read();
        this.write(rest);
    }

    clear(): void {
        rmSync(this.path, { force: true });
    }

    private read(): Record<string, string> {
        try {
            return JSON.parse(readFileSync(this.path, 'utf8')) as Record<string, string>;
        } catch (e) {
            // A damaged file must not be overwritten: it holds the pinned keys and what this device has seen.
            if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};

            throw new Error(`Cannot read ${this.path}: ${(e as Error).message}`);
        }
    }

    private write(values: Record<string, string>): void {
        mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
        const temporary = `${this.path}.${process.pid}.tmp`;
        writeFileSync(temporary, JSON.stringify(values), { mode: 0o600 });
        renameSync(temporary, this.path);
    }
}
