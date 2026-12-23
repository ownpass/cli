import { createHash } from 'node:crypto';

export interface KeyInfo {
    encrypted: boolean;
    /** `type base64`, without a comment. Null when the key does not say what its public half is. */
    publicKey: string | null;
}

/** A textarea or an import may have changed the line ends. ssh-add wants plain ones, and one at the end. */
export const normalizeKey = (text: string): string => `${text.replace(/\r\n?/g, '\n').trim()}\n`;

const MAGIC = 'openssh-key-v1\0';

/** A length of four bytes, then that many bytes: how OpenSSH writes strings. */
function field(data: Buffer, at: number): { value: Buffer; next: number } {
    const end = at + 4 + data.readUInt32BE(at);
    if (end > data.length) throw new RangeError('Cut off');

    return { value: data.subarray(at + 4, end), next: end };
}

/**
 * Reads what is not secret about a private key. The OpenSSH format names its cipher and holds its public key in the
 * clear. The older PEM formats only tell whether they are encrypted.
 */
export function inspectKey(privateKey: string): KeyInfo {
    const text = normalizeKey(privateKey);
    const openssh = /-----BEGIN OPENSSH PRIVATE KEY-----\n([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/.exec(text);
    if (!openssh) return { encrypted: /-----BEGIN ENCRYPTED |^Proc-Type: 4,ENCRYPTED/m.test(text), publicKey: null };

    const data = Buffer.from(openssh[1] as string, 'base64');
    try {
        if (data.toString('latin1', 0, MAGIC.length) !== MAGIC) throw new RangeError('Not a key');
        const cipher = field(data, MAGIC.length);
        const options = field(data, field(data, cipher.next).next);
        // Four bytes with the number of keys, which is one for every key ssh-keygen makes.
        const blob = field(data, options.next + 4).value;
        const type = field(blob, 0).value.toString('latin1');
        if (!/^[a-z0-9@.-]+$/.test(type)) throw new RangeError('Not a key type');

        return { encrypted: cipher.value.toString('latin1') !== 'none', publicKey: `${type} ${blob.toString('base64')}` };
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;

        return { encrypted: false, publicKey: null };
    }
}

/** The public key of an item: taken from the private key, else from the field, which can have been typed wrong. */
export function publicKeyOf(fields: Record<string, string>): string | null {
    const derived = fields.private ? inspectKey(fields.private).publicKey : null;
    if (derived) return derived;
    const stored = /^\s*((?:ssh|ecdsa|sk)-[a-z0-9@.-]+ [A-Za-z0-9+/]+=*)/.exec(fields.public ?? '');

    return stored ? stored[1] as string : null;
}

/** As ssh-add -l shows it. */
export function fingerprint(publicKey: string): string {
    const blob = Buffer.from(publicKey.split(' ')[1] ?? '', 'base64');

    return `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
}
