const string = (value: string | Buffer): Buffer => {
    const bytes = Buffer.from(value);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);

    return Buffer.concat([length, bytes]);
};

const blob = Buffer.concat([string('ssh-ed25519'), string(Buffer.alloc(32, 7))]);

export const PUBLIC_KEY = `ssh-ed25519 ${blob.toString('base64')}`;

/** The clear part of an OpenSSH private key, which is all this program reads. There is no real secret in it. */
export function opensshKey(cipher: string): string {
    const one = Buffer.alloc(4);
    one.writeUInt32BE(1);
    const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), string(cipher), string('none'), string(''), one, string(blob)]);

    return `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.toString('base64')}\n-----END OPENSSH PRIVATE KEY-----\n`;
}
