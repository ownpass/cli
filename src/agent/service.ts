import { readFile, stat } from 'node:fs/promises';
import { ApiClient, ApiError } from '@ownpass/web-core/api/client';
import { LocalDeviceStore, LoginFlow, type Step, type Unlocked } from '@ownpass/web-core/auth/login';
import { unlockVault } from '@ownpass/web-core/auth/unlock';
import type { Account } from '@ownpass/web-core/api/types';
import { buildExport } from '@ownpass/web-core/vault/export';
import { MAX_FILE_BYTES, readImportFile } from '@ownpass/web-core/vault/import/read';
import { planImport, runImport } from '@ownpass/web-core/vault/import/run';
import type { ImportItem } from '@ownpass/web-core/vault/import/types';
import { LocalPinStore, Pins } from '@ownpass/web-core/vault/pins';
import { LocalSeenStore, Vault } from '@ownpass/web-core/vault/vault';
import { fieldValue, findOne, search } from '../find.ts';
import { publicKeyOf } from '../ssh/key.ts';
import { PROTOCOL, type LoginStep, type Request, type Results, type Status } from './protocol.ts';

export const CLIENT = 'cli';
export const MAX_MINUTES = 15;
/** Items written per request, so that a long import shows progress and does not run into the timeout. */
export const IMPORT_BATCH = 20;

export class AgentError extends Error {
    constructor(readonly code: string, message: string) {
        super(message);
    }
}

export interface ServiceOptions {
    storage: (server: string) => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    fetcher?: typeof fetch;
    now?: () => number;
}

const sshItems = (vault: Vault) => [...vault.items.values()].filter((item) => item.type === 'ssh');

/** What the agent does, apart from the socket. It is the only place where the vault key lives. */
export class AgentService {
    private api: ApiClient | null = null;
    private flow: LoginFlow | null = null;
    private account: Account | null = null;
    private vault: Vault | null = null;
    private server: string | null = null;
    private minutes = MAX_MINUTES;
    private usedAt = 0;
    /** Items of a planned import that are not written yet. */
    private importing: ImportItem[] = [];
    private readonly now: () => number;

    constructor(private readonly options: ServiceOptions) {
        this.now = options.now ?? Date.now;
    }

    async handle<R extends Request>(request: R): Promise<Results[R['op']]> {
        return await this.run(request) as Results[R['op']];
    }

    /** Locks once nobody asked for anything for too long. Also called on a timer, so the key does not linger. */
    expire(): void {
        if (this.vault && this.now() - this.usedAt >= this.minutes * 60_000) this.lock();
    }

    private async run(request: Request): Promise<unknown> {
        this.expire();
        switch (request.op) {
            case 'status':
                return this.status();
            case 'begin':
                return this.begin(request.server, request.email, request.password);
            case 'registerDevice':
                return this.follow(await this.pending().registerDevice(request.name));
            case 'resendCode':
                await this.pending().resendCode(request.deviceId);

                return null;
            case 'activate':
                return this.follow(await this.pending().activate(request.deviceId, request.code));
            case 'mfa':
                return this.follow(await this.pending().verifyMfa(request.code));
            case 'unlock':
                await this.unlock(request.password);

                return null;
            case 'timeout':
                if (!(request.minutes > 0 && request.minutes <= MAX_MINUTES)) throw new AgentError('usage', `The timeout is at most ${MAX_MINUTES} minutes.`);
                this.minutes = request.minutes;
                this.usedAt = this.now();

                return null;
            case 'lock':
                this.lock();

                return null;
            case 'logout':
                await this.logout();

                return null;
            case 'list': {
                const { vault, warnings } = await this.synced();

                return { entries: search(vault.items.values(), vault.types, request.query), warnings };
            }
            case 'get': {
                const { vault, warnings } = await this.synced();
                const item = findOne(vault.items.values(), vault.types, request.query);

                return { name: item.name, ...await fieldValue(item, vault.types, request.field, this.now()), warnings };
            }
            case 'export':
                return this.export(request.password);
            case 'importPlan':
                return this.importPlan(request.path);
            case 'importNext':
                return this.importNext();
            case 'sshKeys': {
                const { vault, warnings } = await this.synced();
                const items = sshItems(vault);
                const keys = search(items, vault.types, request.query).map(({ id, name }) => {
                    const fields = vault.items.get(id)?.fields ?? {};

                    return { name, host: fields.host ?? '', publicKey: publicKeyOf(fields) };
                });

                return { keys, warnings };
            }
            case 'sshKey': {
                const { vault, warnings } = await this.synced();
                const item = findOne(sshItems(vault), vault.types, request.query);
                if (!item.fields.private) throw new AgentError('usage', `"${item.name}" has no private key.`);

                return {
                    name: item.name, privateKey: item.fields.private, passphrase: item.fields.passphrase ?? '',
                    publicKey: publicKeyOf(item.fields), warnings,
                };
            }
            case 'createSshKey': {
                const { vault, warnings } = await this.synced();
                const wanted = request.name.toLowerCase();
                if (sshItems(vault).some((item) => item.name.toLowerCase() === wanted)) {
                    throw new AgentError('usage', `There is already an SSH key called "${request.name}".`);
                }
                await vault.create('ssh', request.name, {
                    private: request.privateKey, public: request.publicKey,
                    ...(request.passphrase ? { passphrase: request.passphrase } : {}), ...(request.host ? { host: request.host } : {}),
                });

                return { warnings };
            }
        }
    }

    private status(): Status {
        return {
            protocol: PROTOCOL,
            state: this.vault ? 'unlocked' : this.account && this.api?.signedIn ? 'locked' : 'signed-out',
            server: this.server,
            email: this.account?.email ?? null,
            minutes: this.minutes,
        };
    }

    private async begin(server: string, email: string, password: string): Promise<LoginStep> {
        await this.logout();
        const fetcher = this.options.fetcher ?? globalThis.fetch;
        const api = new ApiClient(fetcher, server);
        // A session that cannot be refreshed was ended elsewhere, such as by a password change: nothing stays open.
        api.onSessionLost = () => { this.lock(); this.account = null; };
        this.api = api;
        this.server = server;
        this.flow = new LoginFlow(api, new LocalDeviceStore(this.options.storage(server)), CLIENT);

        return this.follow(await this.flow.begin(email, password));
    }

    private async follow(step: Step): Promise<LoginStep> {
        if (step.kind !== 'done') return step;
        this.flow = null;
        await this.open(step.unlocked);

        return { kind: 'done' };
    }

    private async unlock(password: string): Promise<void> {
        const { api, account } = this;
        if (!api || !account || !api.signedIn) throw new AgentError('signed_out', 'Log in again.');
        try {
            await this.open(await unlockVault(api, account, password));
        } catch (e) {
            if (!api.signedIn) throw new AgentError('signed_out', 'The session ended. Log in again.');

            throw e;
        }
    }

    /** The file shows every secret, so an unlocked vault alone is not enough to make it. */
    private async export(password: string): Promise<Results['export']> {
        const { vault, warnings } = await this.synced();
        const proven = await unlockVault(this.api as ApiClient, this.account as Account, password);
        proven.vaultKey.fill(0);
        proven.secretKey.fill(0);

        return { ...buildExport(vault, new Date(this.now())), warnings };
    }

    private async importPlan(path: string): Promise<Results['importPlan']> {
        this.importing = [];
        const { vault, warnings } = await this.synced();
        const info = await stat(path).catch(() => { throw new AgentError('usage', `Cannot read ${path}. Is the name right?`); });
        if (!info.isFile()) throw new AgentError('usage', `${path} is not a file.`);
        if (info.size > MAX_FILE_BYTES) throw new AgentError('usage', 'This file is too large to be an export.');
        const file = await readImportFile(await readFile(path));
        const plan = planImport(file.items, vault.items.values());
        this.importing = plan.add;

        return {
            source: file.source, add: plan.add.length, duplicates: plan.duplicates, tooLarge: plan.tooLarge,
            fileWarnings: file.warnings, warnings,
        };
    }

    private async importNext(): Promise<Results['importNext']> {
        const { vault } = this;
        if (!vault) throw new AgentError('locked', 'The vault locked during the import. Run: ownpass unlock, then import again.');
        this.usedAt = this.now();
        const batch = this.importing.splice(0, IMPORT_BATCH);
        const result = await runImport(vault, batch, { unlocked: () => this.vault === vault });
        const remaining = result.remaining + this.importing.length;
        // Stopped early: the server is gone or the vault locked. Running the import again picks up the rest.
        const stopped = result.remaining > 0;
        if (stopped) this.importing = [];

        return {
            added: result.added,
            failed: result.failed.map(({ name, error }) => ({ name, message: error instanceof Error ? error.message : String(error) })),
            remaining,
            stopped,
        };
    }

    private async open(unlocked: Unlocked): Promise<void> {
        const storage = this.options.storage(this.server as string);
        const id = unlocked.account.id;
        const vault = new Vault(this.api as ApiClient, unlocked, new LocalSeenStore(id, storage), new Pins(new LocalPinStore(id, storage)));
        await vault.loadTypes();
        this.account = unlocked.account;
        this.vault = vault;
        this.usedAt = this.now();
    }

    private async synced(): Promise<{ vault: Vault; warnings: string[] }> {
        const vault = this.vault;
        if (!vault) {
            throw this.account
                ? new AgentError('locked', 'The vault is locked. Run: ownpass unlock')
                : new AgentError('signed_out', 'You are not logged in. Run: ownpass unlock');
        }
        this.usedAt = this.now();
        const report = await vault.sync();
        const warnings = [...report.warnings];
        if (vault.unreadable.size > 0) warnings.push(`${vault.unreadable.size} record(s) could not be decrypted.`);
        if (vault.blocked.size > 0) warnings.push('The key of an account that shares with you changed. Its items are hidden: check this in the web app.');

        return { vault, warnings };
    }

    private lock(): void {
        this.vault?.lock();
        this.vault = null;
        this.importing = [];
    }

    private async logout(): Promise<void> {
        this.lock();
        const api = this.api;
        this.api = null;
        this.flow = null;
        this.account = null;
        if (!api?.signedIn) return;
        try {
            await api.post('/v1/auth/logout');
        } catch (e) {
            // The session is forgotten here whatever the server says, and it expires there on its own.
            if (!(e instanceof ApiError) && !(e instanceof TypeError)) throw e;
        }
    }

    private pending(): LoginFlow {
        if (!this.flow) throw new AgentError('signed_out', 'Log in again.');

        return this.flow;
    }
}
