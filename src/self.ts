import { isSea } from 'node:sea';

/** How to run this program again, as a standalone executable or as a script. */
export const selfCommand = (...args: string[]): string[] =>
    isSea() ? [process.execPath, ...args] : [process.execPath, process.argv[1] as string, ...args];
