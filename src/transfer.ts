import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { needCurrentAgent, printable, request, warn } from './commands.ts';
import { prompt } from './prompt.ts';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export async function exportVault(target: string | undefined, now = new Date()): Promise<void> {
    const path = target ?? `ownpass-export-${now.toISOString().slice(0, 10)}.json`;
    const taken = () => new Error(`${path} already exists. Name another file, or remove that one.`);
    // Before asking for the password, not after.
    if (path !== '-' && existsSync(path)) throw taken();
    await needCurrentAgent();
    // A locked vault says so before the password is asked for.
    const { state } = await request({ op: 'status' });
    if (state !== 'unlocked') throw new Error('The vault is locked. Run: ownpass unlock');

    const { file, complete, warnings } = await request({ op: 'export', password: await prompt('Master password: ', true) });
    warn(warnings);
    const json = `${JSON.stringify(file, null, 2)}\n`;
    if (path === '-') {
        process.stdout.write(json);
    } else {
        try {
            await writeFile(path, json, { mode: 0o600, flag: 'wx' });
        } catch (e) {
            throw (e as NodeJS.ErrnoException).code === 'EEXIST' ? taken() : e;
        }
        process.stderr.write(`Exported ${count(file.items.length, 'item')} to ${path}. It holds your secrets in plain text.\n`);
    }
    if (!complete) {
        process.stderr.write('Warning: the export is not complete. Some items could not be read or are held back because a key changed.\n');
        process.exitCode = 1;
    }
}

export async function importVault(file: string, options: { yes?: boolean }): Promise<void> {
    await needCurrentAgent();
    // The background process reads the file, and it runs in another folder.
    const plan = await request({ op: 'importPlan', path: resolve(file) });
    warn([...plan.warnings, ...plan.fileWarnings]);
    warn(plan.tooLarge.map((name) => `"${name}" is too large and is left out.`));
    const skipped = plan.duplicates ? ` ${count(plan.duplicates, 'item')} in the vault already.` : '';
    if (plan.add === 0) {
        process.stderr.write(`Nothing to import from this ${plan.source} file.${skipped}\n`);

        return;
    }
    process.stderr.write(`${count(plan.add, 'item')} to import from this ${plan.source} file.${skipped}\n`);
    if (!options.yes && (await prompt('Import? (y/N) ')).trim().toLowerCase() !== 'y') {
        process.stderr.write('Nothing was imported.\n');

        return;
    }

    let added = 0;
    let failed = 0;
    let remaining = plan.add;
    while (remaining > 0) {
        const batch = await request({ op: 'importNext' });
        added += batch.added;
        failed += batch.failed.length;
        warn(batch.failed.map(({ name, message }) => `"${name}" was not imported: ${message}`));
        remaining = batch.remaining;
        if (batch.stopped) break;
        if (remaining > 0) process.stderr.write(`${added + failed} of ${plan.add}\n`);
    }
    process.stderr.write(`Imported ${count(added, 'item')}.\n`);
    if (failed + remaining > 0) {
        process.stderr.write(`${count(failed + remaining, 'item')} not imported. Run the import again to add what is missing.\n`);
        process.exitCode = 1;
    }
}
