import { describe, expect, it } from 'vitest';
import { fingerprint, inspectKey, normalizeKey, publicKeyOf } from '../src/ssh/key.ts';
import { opensshKey, PUBLIC_KEY } from './sshFixtures.ts';

describe('normalizeKey', () => {
    it('gives plain line ends and one at the end', () => {
        const text = '\r\nfirst\r\nsecond';

        const normalized = normalizeKey(text);

        expect(normalized).toBe('first\nsecond\n');
    });
});

describe('inspectKey', () => {
    it('reads the public key of an OpenSSH key', () => {
        const key = opensshKey('none');

        const info = inspectKey(key);

        expect(info).toEqual({ encrypted: false, publicKey: PUBLIC_KEY });
    });

    it('sees that an OpenSSH key has a passphrase', () => {
        const key = opensshKey('aes256-ctr');

        const info = inspectKey(key);

        expect(info.encrypted).toBe(true);
    });

    it('sees that a PEM key has a passphrase', () => {
        const key = '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\nAAAA\n-----END RSA PRIVATE KEY-----';

        const info = inspectKey(key);

        expect(info).toEqual({ encrypted: true, publicKey: null });
    });

    it('takes a damaged key for one it knows nothing about', () => {
        const key = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEA////\n-----END OPENSSH PRIVATE KEY-----';

        const info = inspectKey(key);

        expect(info).toEqual({ encrypted: false, publicKey: null });
    });
});

describe('publicKeyOf', () => {
    it('trusts the private key over the public key field', () => {
        const fields = { private: opensshKey('none'), public: 'ssh-ed25519 AAAAother' };

        const publicKey = publicKeyOf(fields);

        expect(publicKey).toBe(PUBLIC_KEY);
    });

    it('takes the field, without its comment, when the private key does not tell', () => {
        const fields = { private: 'something else', public: 'ssh-rsa AAAAB3Nza== ann@laptop' };

        const publicKey = publicKeyOf(fields);

        expect(publicKey).toBe('ssh-rsa AAAAB3Nza==');
    });
});

describe('fingerprint', () => {
    it('is the unpadded SHA-256 of the key, as ssh-add shows it', () => {
        const publicKey = 'ssh-ed25519 YWJj';

        const result = fingerprint(publicKey);

        expect(result).toBe('SHA256:ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0');
    });
});
