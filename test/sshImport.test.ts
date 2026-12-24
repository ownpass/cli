import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL } from '../src/agent/protocol.ts';
import { ask } from '../src/agent/client.ts';
import { prompt } from '../src/prompt.ts';
import { sshImport } from '../src/ssh/commands.ts';
import { readPublicKey } from '../src/ssh/tools.ts';
import { opensshKey, PUBLIC_KEY } from './sshFixtures.ts';

vi.mock('../src/agent/client.ts', () => ({ ask: vi.fn(), startAgent: vi.fn(), RemoteError: class extends Error {} }));
vi.mock('../src/prompt.ts', () => ({ prompt: vi.fn() }));
vi.mock('../src/ssh/tools.ts', () => ({ readPublicKey: vi.fn(), generateKey: vi.fn(), writeKeyFiles: vi.fn(), addToAgent: vi.fn(), loadedFingerprints: vi.fn(), removeFromAgent: vi.fn() }));

let dir: string;

function file(name: string, text: string): string {
    const path = join(dir, name);
    writeFileSync(path, text);

    return path;
}

function arrangeVault(keys: { name: string; host: string; publicKey: string | null }[] = []): void {
    vi.mocked(ask).mockImplementation(async (body) => (body.op === 'sshKeys' ? { keys, warnings: [] } : { protocol: PROTOCOL, warnings: [] }) as never);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
}

const created = () => vi.mocked(ask).mock.calls.map(([body]) => body).filter((body) => body.op === 'createSshKey');

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'import-'));
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
    vi.resetAllMocks();
});

describe('sshImport', () => {
    it('saves a key under the name of its file, with the comment of the .pub file', async () => {
        // Arrange
        arrangeVault();
        const path = file('deploy', opensshKey('none'));
        file('deploy.pub', `${PUBLIC_KEY} ann@laptop\n`);

        // Act
        await sshImport([path], {});

        // Assert
        expect(created()).toEqual([expect.objectContaining({ name: 'deploy', publicKey: `${PUBLIC_KEY} ann@laptop`, passphrase: '' })]);
    });

    it('asks for the passphrase again until it opens the key, and saves it', async () => {
        // Arrange
        arrangeVault();
        const path = file('deploy', opensshKey('aes256-ctr'));
        vi.mocked(prompt).mockResolvedValueOnce('typo').mockResolvedValueOnce('secret');
        vi.mocked(readPublicKey).mockImplementation((_, passphrase) => (passphrase === 'secret' ? PUBLIC_KEY : null));

        // Act
        await sshImport([path], {});

        // Assert
        expect(created()).toEqual([expect.objectContaining({ passphrase: 'secret' })]);
    });

    it('skips a key that the vault already holds under another name', async () => {
        // Arrange
        arrangeVault([{ name: 'old', host: '', publicKey: PUBLIC_KEY }]);
        const path = file('deploy', opensshKey('none'));

        // Act
        await sshImport([path], {});

        // Assert
        expect(created()).toEqual([]);
    });

    it('refuses a file that is not a private key', async () => {
        // Arrange
        arrangeVault();
        const path = file('notes', 'hello');

        // Act
        const result = sshImport([path], {});

        // Assert
        await expect(result).rejects.toThrow('is not a private key');
    });
});
