import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assetName, install, isNewer, latestVersion } from '../src/update.ts';

let dir: string;
let target: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ownpass-test-'));
    target = join(dir, 'ownpass');
    writeFileSync(target, 'old program');
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const release = (binary: string, summed = binary): typeof fetch => async (url) => new Response(
    String(url).endsWith('SHA256SUMS') ? `${createHash('sha256').update(summed).digest('hex')}  ${assetName()}\n` : binary,
);

describe('isNewer', () => {
    it('compares numbers, not text', () => {
        const newer = isNewer('0.10.0', '0.9.0');

        expect(newer).toBe(true);
    });

    it('does not offer an older version', () => {
        const newer = isNewer('1.0.0', '1.0.1');

        expect(newer).toBe(false);
    });
});

describe('latestVersion', () => {
    it('reads the version from where GitHub sends us', async () => {
        const fetcher: typeof fetch = async () => new Response(null, { status: 302, headers: { Location: 'https://github.com/ownpass/cli/releases/tag/v1.2.3' } });

        const version = await latestVersion(fetcher);

        expect(version).toBe('1.2.3');
    });

    it('fails when there is no release', async () => {
        const fetcher: typeof fetch = async () => new Response(null, { status: 404 });

        const act = latestVersion(fetcher);

        await expect(act).rejects.toThrow('No release was found');
    });
});

describe('install', () => {
    it('replaces the program with the download', async () => {
        const fetcher = release('new program');

        await install('1.2.3', target, fetcher, () => '1.2.3');

        expect(readFileSync(target, 'utf8')).toBe('new program');
        expect(readdirSync(dir)).toEqual(['ownpass']);
    });

    it('keeps the old program when the checksum is wrong', async () => {
        const fetcher = release('tampered', 'new program');

        const act = install('1.2.3', target, fetcher, () => '1.2.3');

        await expect(act).rejects.toThrow('checksum');
        expect(readFileSync(target, 'utf8')).toBe('old program');
    });

    it('keeps the old program when the download is another version', async () => {
        const fetcher = release('new program');

        const act = install('1.2.3', target, fetcher, () => '1.0.0');

        await expect(act).rejects.toThrow('expected version');
        expect(readFileSync(target, 'utf8')).toBe('old program');
        expect(readdirSync(dir)).toEqual(['ownpass']);
    });
});
