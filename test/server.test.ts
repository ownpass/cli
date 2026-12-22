import { describe, expect, it } from 'vitest';
import { serverOrigin } from '../src/server.ts';

describe('serverOrigin', () => {
    it('adds https to a bare host and drops the path', () => {
        const typed = ' vault.example.com/some/page ';

        const origin = serverOrigin(typed);

        expect(origin).toBe('https://vault.example.com');
    });

    it('allows plain http for this computer', () => {
        const typed = 'http://localhost:8080';

        const origin = serverOrigin(typed);

        expect(origin).toBe('http://localhost:8080');
    });

    it('refuses plain http for another host', () => {
        const act = () => serverOrigin('http://vault.example.com');

        expect(act).toThrow('https://');
    });
});
