import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiClient } from '@ownpass/web-core/api/client';
import { register } from '@ownpass/web-core/auth/register';
import { FakeServer } from '@ownpass/web-core/testing/fakeServer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentService, IMPORT_BATCH } from '../src/agent/service.ts';

const SERVER = 'http://x';
const EMAIL = 'ann@example.com';
const PASSWORD = 'correct horse battery staple';

let fake: FakeServer;
let service: AgentService;
let time: number;
let records: unknown[];

/** The fake knows the login. The vault it leads to starts empty. */
const fetcher: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (path === '/v1/item-types') return json([]);
    if (path === '/v1/records' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { id: string; key: string; data: string };
        const now = '2026-01-01T00:00:00Z';
        const ownerId = String(fake.accounts.get(EMAIL)?.body.accountId);
        const record = { ...body, ownerId, revision: 1, access: 'owner', keyType: 'vault', createdAt: now, updatedAt: now, deletedAt: null };
        records.push(record);

        return json(record);
    }
    if (path === '/v1/records') return json({ records, cursor: '1', hasMore: false });
    if (path === '/v1/account/keys') {
        const { accountId, kdf, protectedVaultKey, publicKey, encryptedPrivateKey } = fake.accounts.get(EMAIL)?.body ?? {};

        return json({ accountId, kdf, protectedVaultKey, publicKey, encryptedPrivateKey });
    }
    if (path === '/v1/auth/logout') return new Response(null, { status: 204 });

    return fake.fetch(url, init);
};

async function logIn(): Promise<void> {
    await service.handle({ op: 'begin', server: SERVER, email: EMAIL, password: PASSWORD });
    const step = await service.handle({ op: 'registerDevice', name: 'test' });
    if (step.kind !== 'code') throw new Error(`Unexpected step ${step.kind}`);
    await service.handle({ op: 'activate', deviceId: step.deviceId, code: fake.activationCode });
}

beforeEach(async () => {
    fake = new FakeServer();
    await register(new ApiClient(fake.fetch, SERVER), EMAIL, 'Ann', PASSWORD);
    const values = new Map<string, string>();
    const storage = {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
    };
    time = 0;
    records = [];
    service = new AgentService({ storage: () => storage, fetcher, now: () => time });
});

describe('AgentService', () => {
    it('is unlocked after activating a new device', async () => {
        await logIn();

        const status = await service.handle({ op: 'status' });

        expect(status).toMatchObject({ state: 'unlocked', email: EMAIL, server: SERVER });
    });

    it('asks for the second factor when the account has one', async () => {
        fake.enableMfa(EMAIL);
        await service.handle({ op: 'begin', server: SERVER, email: EMAIL, password: PASSWORD });
        const step = await service.handle({ op: 'registerDevice', name: 'test' });

        const next = await service.handle({ op: 'activate', deviceId: (step as { deviceId: string }).deviceId, code: fake.activationCode });

        expect(next).toEqual({ kind: 'mfa' });
    });

    it('locks after the timeout without a command', async () => {
        await logIn();
        time += 15 * 60_000;

        const act = service.handle({ op: 'list' });

        await expect(act).rejects.toMatchObject({ code: 'locked' });
    });

    it('counts the timeout from the last command', async () => {
        await logIn();
        time += 14 * 60_000;
        await service.handle({ op: 'list' });
        time += 14 * 60_000;

        const status = await service.handle({ op: 'status' });

        expect(status.state).toBe('unlocked');
    });

    it('unlocks again with the password alone', async () => {
        await logIn();
        await service.handle({ op: 'lock' });

        await service.handle({ op: 'unlock', password: PASSWORD });

        expect((await service.handle({ op: 'status' })).state).toBe('unlocked');
    });

    it('stays locked on a wrong password', async () => {
        await logIn();
        await service.handle({ op: 'lock' });

        const act = service.handle({ op: 'unlock', password: 'wrong' });

        await expect(act).rejects.toThrow('not right');
        expect((await service.handle({ op: 'status' })).state).toBe('locked');
    });

    it('does not allow a timeout above the maximum', async () => {
        const act = service.handle({ op: 'timeout', minutes: 60 });

        await expect(act).rejects.toMatchObject({ code: 'usage' });
    });

    it('forgets the session on logout', async () => {
        await logIn();

        await service.handle({ op: 'logout' });

        expect((await service.handle({ op: 'status' })).state).toBe('signed-out');
    });
});

const newKey = { op: 'createSshKey', name: 'Deploy', privateKey: 'PRIVATE', publicKey: 'ssh-ed25519 AAAA deploy', passphrase: '', host: 'web01' } as const;

describe('AgentService SSH keys', () => {
    it('saves a new key and gives it back by name', async () => {
        // Arrange
        await logIn();
        await service.handle(newKey);

        // Act
        const key = await service.handle({ op: 'sshKey', query: 'deploy' });

        // Assert
        expect(key).toMatchObject({ name: 'Deploy', privateKey: 'PRIVATE', passphrase: '', publicKey: 'ssh-ed25519 AAAA' });
    });

    it('lists keys without their private half', async () => {
        // Arrange
        await logIn();
        await service.handle(newKey);

        // Act
        const { keys } = await service.handle({ op: 'sshKeys' });

        // Assert
        expect(keys).toEqual([{ name: 'Deploy', host: 'web01', publicKey: 'ssh-ed25519 AAAA' }]);
    });

    it('refuses a second key with the same name', async () => {
        // Arrange
        await logIn();
        await service.handle(newKey);

        // Act
        const act = service.handle({ ...newKey, name: 'deploy' });

        // Assert
        await expect(act).rejects.toThrow('already an SSH key');
    });
});

describe('AgentService export and import', () => {
    let folder: string;

    beforeEach(async () => {
        folder = await mkdtemp(join(tmpdir(), 'ownpass-test-'));
        await logIn();
    });

    afterEach(async () => {
        await rm(folder, { recursive: true, force: true });
    });

    const exportFile = async (...names: string[]): Promise<string> => {
        const path = join(folder, 'export.json');
        const items = names.map((name) => ({ type: 'login', name, fields: { password: `pw of ${name}` } }));
        await writeFile(path, JSON.stringify({ format: 'ownpass-export', version: 1, items }));

        return path;
    };

    const importAll = async (path: string): Promise<void> => {
        await service.handle({ op: 'importPlan', path });
        while ((await service.handle({ op: 'importNext' })).remaining > 0);
    };

    it('exports the items of the vault for the master password', async () => {
        // Arrange
        await importAll(await exportFile('GitHub'));

        // Act
        const { file, complete } = await service.handle({ op: 'export', password: PASSWORD });

        // Assert
        expect(file.items).toMatchObject([{ type: 'login', name: 'GitHub', fields: { password: 'pw of GitHub' } }]);
        expect(complete).toBe(true);
    });

    it('does not export for a wrong password', async () => {
        const act = service.handle({ op: 'export', password: 'wrong' });

        await expect(act).rejects.toThrow();
    });

    it('writes nothing when an import is only planned', async () => {
        // Arrange
        const path = await exportFile('GitHub', 'GitLab');

        // Act
        const plan = await service.handle({ op: 'importPlan', path });

        // Assert
        expect(plan).toMatchObject({ source: 'OwnPass', add: 2, duplicates: 0 });
        expect(records).toHaveLength(0);
    });

    it('imports more items than fit in one batch', async () => {
        // Arrange
        const names = Array.from({ length: IMPORT_BATCH + 1 }, (_, i) => `item ${i}`);
        await service.handle({ op: 'importPlan', path: await exportFile(...names) });

        // Act
        const first = await service.handle({ op: 'importNext' });
        const second = await service.handle({ op: 'importNext' });

        // Assert
        expect(first).toMatchObject({ added: IMPORT_BATCH, remaining: 1, stopped: false });
        expect(second).toMatchObject({ added: 1, remaining: 0 });
        expect(records).toHaveLength(IMPORT_BATCH + 1);
    });

    it('skips items that are in the vault already', async () => {
        // Arrange
        const path = await exportFile('GitHub');
        await importAll(path);

        // Act
        const plan = await service.handle({ op: 'importPlan', path });

        // Assert
        expect(plan).toMatchObject({ add: 0, duplicates: 1 });
    });

    it('drops a planned import when the vault is locked', async () => {
        // Arrange
        await service.handle({ op: 'importPlan', path: await exportFile('GitHub') });
        await service.handle({ op: 'lock' });

        // Act
        const act = service.handle({ op: 'importNext' });

        // Assert
        await expect(act).rejects.toMatchObject({ code: 'locked' });
        expect(records).toHaveLength(0);
    });
});
