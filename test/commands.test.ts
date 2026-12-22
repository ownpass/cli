import { afterEach, describe, expect, it, vi } from 'vitest';
import { ask } from '../src/agent/client.ts';
import { copySecret } from '../src/clipboard.ts';
import { copy, get } from '../src/commands.ts';

vi.mock('../src/agent/client.ts', () => ({ ask: vi.fn(), startAgent: vi.fn(), RemoteError: class extends Error {} }));
vi.mock('../src/clipboard.ts', () => ({ copySecret: vi.fn(), CLEAR_SECONDS: 30 }));

const found = { name: 'GitHub', field: 'password', value: 's3cret', warnings: [] };

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('copy', () => {
    it('puts the value on the clipboard and prints nothing to standard output', async () => {
        // Arrange
        vi.mocked(ask).mockResolvedValue(found);
        const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
        vi.spyOn(process.stderr, 'write').mockReturnValue(true);

        // Act
        await copy('github', {});

        // Assert
        expect(copySecret).toHaveBeenCalledWith('s3cret');
        expect(stdout).not.toHaveBeenCalled();
    });
});

describe('get', () => {
    it('prints the value and leaves the clipboard alone', async () => {
        // Arrange
        vi.mocked(ask).mockResolvedValue(found);
        const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

        // Act
        await get('github', {});

        // Assert
        expect(stdout).toHaveBeenCalledWith(expect.stringMatching(/^s3cret\n?$/));
        expect(copySecret).not.toHaveBeenCalled();
    });
});
