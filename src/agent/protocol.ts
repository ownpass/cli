import type { Entry } from '../find.ts';

/** Raised by one, when a newer CLI may not understand an older agent that is still running. */
export const PROTOCOL = 2;

export type Request =
    | { op: 'status' }
    | { op: 'begin'; server: string; email: string; password: string }
    | { op: 'registerDevice'; name: string }
    | { op: 'resendCode'; deviceId: string }
    | { op: 'activate'; deviceId: string; code: string }
    | { op: 'mfa'; code: string }
    | { op: 'unlock'; password: string }
    | { op: 'timeout'; minutes: number }
    | { op: 'lock' }
    | { op: 'logout' }
    | { op: 'list'; query?: string }
    | { op: 'get'; query: string; field?: string }
    | { op: 'sshKeys'; query?: string }
    | { op: 'sshKey'; query: string }
    | { op: 'createSshKey'; name: string; privateKey: string; publicKey: string; passphrase: string; host: string };

export interface Status {
    protocol: number;
    state: 'signed-out' | 'locked' | 'unlocked';
    server: string | null;
    email: string | null;
    minutes: number;
}

/** The steps of a login, without the keys: those stay in the agent. */
export type LoginStep =
    | { kind: 'device'; knownDeviceId: string | null }
    | { kind: 'code'; deviceId: string }
    | { kind: 'mfa' }
    | { kind: 'done' };

export interface Results {
    status: Status;
    begin: LoginStep;
    registerDevice: LoginStep;
    resendCode: null;
    activate: LoginStep;
    mfa: LoginStep;
    unlock: null;
    timeout: null;
    lock: null;
    logout: null;
    list: { entries: Entry[]; warnings: string[] };
    get: { name: string; field: string; value: string; warnings: string[] };
    sshKeys: { keys: SshEntry[]; warnings: string[] };
    sshKey: { name: string; privateKey: string; passphrase: string; publicKey: string | null; warnings: string[] };
    createSshKey: { warnings: string[] };
}

export interface SshEntry {
    name: string;
    host: string;
    publicKey: string | null;
}

export type Response =
    | { ok: true; result: unknown }
    | { ok: false; code: string; message: string };
