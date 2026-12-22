import type { ItemType } from '@ownpass/web-core/vault/itemTypes';
import { typeById } from '@ownpass/web-core/vault/itemTypes';
import type { Item } from '@ownpass/web-core/vault/vault';
import { totpCode } from '@ownpass/web-core/vault/totp';

export interface Entry {
    id: string;
    name: string;
    type: string;
    subtitle: string;
}

function entry(item: Item, types: ItemType[]): Entry {
    const type = typeById(types, item.type);
    const field = type?.fields.find((f) => f.name === type.subtitle && !f.secret);

    return { id: item.id, name: item.name, type: item.type, subtitle: field ? item.fields[field.name] ?? '' : '' };
}

const byName = (a: Entry, b: Entry): number => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** Items whose name, type or visible subtitle holds the query. Secrets are never searched. */
export function search(items: Iterable<Item>, types: ItemType[], query = ''): Entry[] {
    const wanted = query.toLowerCase();

    return [...items].map((item) => entry(item, types))
        .filter((e) => [e.name, e.type, e.subtitle].some((text) => text.toLowerCase().includes(wanted)))
        .sort(byName);
}

/** The one item meant by an id, a name, or a part of a name. Anything that could mean two items is refused. */
export function findOne(items: Iterable<Item>, types: ItemType[], query: string): Item {
    const all = [...items];
    const wanted = query.toLowerCase();
    let matches = all.filter((item) => item.id === wanted);
    if (matches.length === 0) matches = all.filter((item) => item.name.toLowerCase() === wanted);
    if (matches.length === 0 && wanted !== '') matches = all.filter((item) => item.name.toLowerCase().includes(wanted));
    if (matches.length === 1) return matches[0] as Item;
    if (matches.length === 0) throw new Error(`Nothing is called "${query}".`);

    const choices = matches.map((item) => entry(item, types)).sort(byName).map((e) => `  ${e.id}  ${e.name}${e.subtitle ? ` (${e.subtitle})` : ''}`);

    throw new Error(`More than one item matches "${query}". Use the id:\n${choices.join('\n')}`);
}

/** One value of an item. Without a field name: the password, else the first secret the item has. */
export async function fieldValue(item: Item, types: ItemType[], field: string | undefined, now = Date.now()): Promise<{ field: string; value: string }> {
    const fields = typeById(types, item.type)?.fields ?? [];
    const present = Object.keys(item.fields).filter((name) => item.fields[name]);
    const name = field
        ?? fields.find((f) => f.password && item.fields[f.name])?.name
        ?? fields.find((f) => f.secret && item.fields[f.name])?.name;
    const value = name === undefined || !Object.hasOwn(item.fields, name) ? '' : item.fields[name] ?? '';
    if (name === undefined || value === '') {
        throw new Error(`"${item.name}" has no ${field ? `field "${field}"` : 'secret'}. It has: ${present.join(', ') || 'nothing'}.`);
    }
    // Logins used to hold a one-time code. A saved one still gives the code, not the setup key.
    const known = fields.find((f) => f.name === name);
    if (!(known ? known.otp : name === 'otp')) return { field: name, value };

    const otp = await totpCode(value, now);
    if (!otp) throw new Error(`The one-time password setup of "${item.name}" is not valid.`);

    return { field: name, value: otp.code };
}
