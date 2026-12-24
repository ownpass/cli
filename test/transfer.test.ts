import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask } from '../src/agent/client.ts';
import { PROTOCOL } from '../src/agent/protocol.ts';
import { prompt } from '../src/prompt.ts';
import { exportVault, importVault } from '../src/transfer.ts';

vi.mock('../src/agent/client.ts', () => ({ ask: vi.fn(), startAgent: vi.fn(), RemoteError: class extends Error {} }));
vi.mock('../src/prompt.ts', () => ({ prompt: vi.fn() }));

const file = { format: 'ownpass-export' as const, version: 1 as const, exportedAt: '2026-01-01T00:00:00Z', items: [] };
const plan = { source: 'OwnPass' as const, add: 30, duplicates: 0, tooLarge: [], fileWarnings: [], warnings: [] };
let folder: string;

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ownpass-test-'));
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});

afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
    process.exitCode = 0;
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const agent = (answers: Record<string, unknown>) => vi.mocked(ask).mockImplementation(async (request) => answers[request.op] as never);

describe('exportVault', () => {
    it('writes a file that only its owner can read', async () => {
        // Arrange
        agent({ status: { state: 'unlocked', protocol: PROTOCOL }, export: { file, complete: true, warnings: [] } });
        const path = join(folder, 'vault.json');

        // Act
        await exportVault(path);

        // Assert
        expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(file);
        expect((await stat(path)).mode & 0o777).toBe(0o600);
    });

    it('does not overwrite a file, and asks for no password then', async () => {
        // Arrange
        const path = join(folder, 'vault.json');
        await writeFile(path, 'mine');

        // Act
        const act = exportVault(path);

        // Assert
        await expect(act).rejects.toThrow('already exists');
        expect(await readFile(path, 'utf8')).toBe('mine');
        expect(prompt).not.toHaveBeenCalled();
    });
});

describe('importVault', () => {
    it('writes nothing without a yes', async () => {
        // Arrange
        agent({ importPlan: plan });
        vi.mocked(prompt).mockResolvedValue('');

        // Act
        await importVault('x.json', {});

        // Assert
        expect(ask).not.toHaveBeenCalledWith({ op: 'importNext' });
    });

    it('fails when the agent gives up before the end', async () => {
        // Arrange
        agent({ importPlan: plan, importNext: { added: 0, failed: [], remaining: 30, stopped: true } });

        // Act
        await importVault('x.json', { yes: true });

        // Assert
        expect(process.exitCode).toBe(1);
        expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('30 items not imported'));
    });
});
