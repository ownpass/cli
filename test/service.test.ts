import { ApiClient } from '@ownpass/web-core/api/client';
import { register } from '@ownpass/web-core/auth/register';
import { FakeServer } from '@ownpass/web-core/testing/fakeServer';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentService } from '../src/agent/service.ts';

const SERVER = 'http://x';
const EMAIL = 'ann@example.com';
const PASSWORD = 'correct horse battery staple';

let fake: FakeServer;
let service: AgentService;
let time: number;

/** The fake knows the login. The vault it leads to is empty here. */
const fetcher: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (path === '/v1/item-types') return json([]);
    if (path === '/v1/records') return json({ records: [], cursor: '1', hasMore: false });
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
