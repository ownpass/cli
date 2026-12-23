import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addToAgent, loadedFingerprints } from '../src/ssh/tools.ts';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

let runtime: string;

const answer = (status: number, stdout = '') => ({ status, stdout, stderr: '', pid: 1, output: [], signal: null });

beforeEach(() => {
    runtime = mkdtempSync(join(tmpdir(), 'ownpass-test-'));
    vi.stubEnv('XDG_RUNTIME_DIR', runtime);
    vi.stubEnv('SSH_AUTH_SOCK', '/run/agent');
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    rmSync(runtime, { recursive: true, force: true });
});

describe('addToAgent', () => {
    it('pipes the key to ssh-add with the lifetime in seconds and the confirmation', () => {
        vi.mocked(spawnSync).mockReturnValue(answer(0));

        addToAgent('KEY', { passphrase: '', minutes: 5, confirm: true });

        expect(spawnSync).toHaveBeenCalledWith('ssh-add', ['-t', '300', '-c', '-'], expect.objectContaining({ input: 'KEY\n' }));
    });

    it('sets no lifetime for 0 minutes', () => {
        vi.mocked(spawnSync).mockReturnValue(answer(0));

        addToAgent('KEY', { passphrase: '', minutes: 0, confirm: false });

        expect(spawnSync).toHaveBeenCalledWith('ssh-add', ['-'], expect.anything());
    });

    it('fails when ssh-add refuses the key', () => {
        vi.mocked(spawnSync).mockReturnValue(answer(1));

        const act = () => addToAgent('KEY', { passphrase: 'wrong', minutes: 5, confirm: false });

        expect(act).toThrow('Is the passphrase right?');
    });

    it('says so when there is no ssh-agent', () => {
        vi.stubEnv('SSH_AUTH_SOCK', '');

        const act = () => addToAgent('KEY', { passphrase: '', minutes: 5, confirm: false });

        expect(act).toThrow('No ssh-agent');
    });
});

describe('loadedFingerprints', () => {
    it('reads the fingerprints ssh-add lists', () => {
        vi.mocked(spawnSync).mockReturnValue(answer(0, '256 SHA256:abc+/9 deploy (ED25519)\n'));

        const loaded = loadedFingerprints();

        expect([...loaded]).toEqual(['SHA256:abc+/9']);
    });
});
