import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL } from '../src/agent/protocol.ts';
import { ask } from '../src/agent/client.ts';
import { prompt } from '../src/prompt.ts';
import { sshGenerate } from '../src/ssh/commands.ts';
import { generateKey, writeKeyFiles } from '../src/ssh/tools.ts';

vi.mock('../src/agent/client.ts', () => ({ ask: vi.fn(), startAgent: vi.fn(), RemoteError: class extends Error {} }));
vi.mock('../src/prompt.ts', () => ({ prompt: vi.fn() }));
vi.mock('../src/ssh/tools.ts', () => ({ generateKey: vi.fn(), writeKeyFiles: vi.fn(), addToAgent: vi.fn(), loadedFingerprints: vi.fn(), removeFromAgent: vi.fn() }));

const pair = { privateKey: 'PRIVATE', publicKey: 'ssh-ed25519 AAAA', summary: '' };

function arrange(): void {
    vi.mocked(ask).mockImplementation(async (body) => (body.op === 'sshKeys' ? { keys: [], warnings: [] } : { protocol: PROTOCOL, warnings: [] }) as never);
    vi.mocked(generateKey).mockReturnValue(pair);
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
});

describe('sshGenerate', () => {
    it('asks for the passphrase again until both answers are the same, and saves it', async () => {
        // Arrange
        arrange();
        vi.mocked(prompt).mockResolvedValueOnce('secret').mockResolvedValueOnce('typo')
            .mockResolvedValueOnce('secret').mockResolvedValueOnce('secret');

        // Act
        await sshGenerate('deploy', {});

        // Assert
        expect(prompt).toHaveBeenCalledTimes(4);
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ op: 'createSshKey', passphrase: 'secret' }));
    });

    it('writes no files unless one is named', async () => {
        // Arrange
        arrange();

        // Act
        await sshGenerate('deploy', { passphrase: '' });

        // Assert
        expect(writeKeyFiles).not.toHaveBeenCalled();
    });

    it('writes the files that are named', async () => {
        // Arrange
        arrange();

        // Act
        await sshGenerate('deploy', { passphrase: '', file: '/nowhere/id' });

        // Assert
        expect(writeKeyFiles).toHaveBeenCalledWith('/nowhere/id', pair);
    });
});
