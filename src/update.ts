import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';

export const RELEASES = 'https://github.com/ownpass/cli/releases';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

export const assetName = (platform: string = process.platform, arch: string = process.arch): string => `ownpass-${platform}-${arch}`;

export function isNewer(candidate: string, current: string): boolean {
    const [a, b] = [candidate, current].map((version) => version.split('.').map(Number)) as [number[], number[]];
    const at = [0, 1, 2].find((i) => a[i] !== b[i]);

    return at !== undefined && (a[at] ?? 0) > (b[at] ?? 0);
}

/** GitHub sends /releases/latest on to the page of the newest release, whose address ends in its tag. */
export async function latestVersion(fetcher: typeof fetch = fetch): Promise<string> {
    const response = await fetcher(`${RELEASES}/latest`, { redirect: 'manual' });
    const version = response.headers.get('location')?.split('/tag/v')[1];
    if (!version || !VERSION_PATTERN.test(version)) throw new Error(`No release was found at ${RELEASES}`);

    return version;
}

async function download(fetcher: typeof fetch, url: string): Promise<Buffer> {
    const response = await fetcher(url);
    if (!response.ok) throw new Error(`Downloading ${url} failed: ${response.status}`);

    return Buffer.from(await response.arrayBuffer());
}

/** The version a program says it is. A download that cannot answer this would leave the person without a client. */
const runVersion = (path: string): string => execFileSync(path, ['--version'], { encoding: 'utf8' }).trim();

/**
 * Puts the given release in place of the executable. The new file is written next to it and moved over it, so there is
 * never a half written program, and a running one is not disturbed.
 */
export async function install(version: string, target: string, fetcher: typeof fetch = fetch, versionOf = runVersion): Promise<void> {
    const base = `${RELEASES}/download/v${version}`;
    const name = assetName();
    const sums = (await download(fetcher, `${base}/SHA256SUMS`)).toString('utf8');
    const expected = sums.split('\n').map((line) => line.trim().split(/\s+/)).find((parts) => parts[1] === name)?.[0];
    if (!expected) throw new Error(`Release ${version} has nothing for this computer (${name}).`);
    const binary = await download(fetcher, `${base}/${name}`);
    if (createHash('sha256').update(binary).digest('hex') !== expected) throw new Error('The download does not match its checksum. Nothing was changed.');

    const temporary = `${target}.${process.pid}.new`;
    try {
        writeFileSync(temporary, binary, { mode: 0o755 });
        chmodSync(temporary, 0o755);
        if (versionOf(temporary) !== version) throw new Error('The downloaded program is not the expected version. Nothing was changed.');
        renameSync(temporary, target);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EACCES') throw new Error(`You may not write next to ${target}. Run this as its owner.`);

        throw e;
    } finally {
        rmSync(temporary, { force: true });
    }
}
