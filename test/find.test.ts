import { mergeTypes } from '@ownpass/web-core/vault/itemTypes';
import type { Item } from '@ownpass/web-core/vault/vault';
import { describe, expect, it } from 'vitest';
import { fieldValue, findOne, search } from '../src/find.ts';

const types = mergeTypes([]);
const item = (id: string, name: string, fields: Record<string, string>, type = 'login') => ({ id, name, type, fields }) as unknown as Item;
const github = item('1', 'GitHub', { username: 'ann', password: 'secret-one', otp: 'JBSWY3DPEHPK3PXP' });
const gitlab = item('2', 'GitLab', { username: 'bob', password: 'secret-two' });

describe('search', () => {
    it('does not look inside secrets', () => {
        const items = [github, gitlab];

        const entries = search(items, types, 'secret');

        expect(entries).toEqual([]);
    });

    it('matches the visible subtitle', () => {
        const items = [github, gitlab];

        const entries = search(items, types, 'BOB');

        expect(entries.map((e) => e.name)).toEqual(['GitLab']);
    });
});

describe('findOne', () => {
    it('prefers the whole name over a part of another', () => {
        const items = [item('3', 'GitHub work', {}), github];

        const found = findOne(items, types, 'github');

        expect(found).toBe(github);
    });

    it('refuses a query that could mean two items', () => {
        const act = () => findOne([github, gitlab], types, 'git');

        expect(act).toThrow('More than one item');
    });
});

describe('fieldValue', () => {
    it('gives the password when no field is named', async () => {
        const wanted = undefined;

        const found = await fieldValue(github, types, wanted);

        expect(found).toEqual({ field: 'password', value: 'secret-one' });
    });

    it('gives the current code instead of the one-time password setup', async () => {
        const now = 59_000;

        const found = await fieldValue(github, types, 'otp', now);

        expect(found.value).toMatch(/^\d{6}$/);
    });

    it('says which fields there are when the named one is missing', async () => {
        const act = fieldValue(gitlab, types, 'constructor');

        await expect(act).rejects.toThrow('It has: username, password.');
    });
});
