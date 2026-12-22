import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileStorage } from '../src/storage.ts';

let dir: string;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ownpass-test-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('FileStorage', () => {
    it('keeps a value for the next run in a file only its owner can read', () => {
        const path = join(dir, 'sub', 'state.json');

        new FileStorage(path).setItem('a', 'one');

        expect(new FileStorage(path).getItem('a')).toBe('one');
        expect(statSync(path).mode & 0o777).toBe(0o600);
    });

    it('refuses to replace a damaged file', () => {
        const path = join(dir, 'state.json');
        writeFileSync(path, '{broken');

        const act = () => new FileStorage(path).setItem('a', 'one');

        expect(act).toThrow('Cannot read');
    });
});
