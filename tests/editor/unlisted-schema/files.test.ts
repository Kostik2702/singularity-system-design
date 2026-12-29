import { describe, expect, it } from 'vitest';
import { contracts, whole } from '@tests/storage/foreign-file/support';
import {
  ORDERS,
  ORDERS_CONTRACTS,
  PAYMENTS,
  STOCK,
  enterShop,
  enterUnlisted,
  keptNotice,
  noticeOf,
  putPaymentsOverOrders,
  unlistOrders,
} from './room';

const OTHERS = [
  'schemas/b.json',
  'schemas/b.contracts.json',
  'schemas/d.json',
  'schemas/d.contracts.json',
];

describe('the deletion of a listed schema', () => {
  it.each([
    ['another one is open', STOCK.id],
    ['it is open itself', ORDERS.id],
  ])('tells of the file that was left when %s', async (_name, open) => {
    const room = await enterShop(open);

    await putPaymentsOverOrders(room.folder);
    const left = await room.folder.get(ORDERS.file);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice());
    expect(await room.folder.get(ORDERS.file)).toBe(left);
  });

  it('says nothing when its own file goes with it', async () => {
    const room = await enterShop();

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toBeNull();
    expect(await room.folder.has(ORDERS.file)).toBe(false);
  });
});

describe('the deletion of an unlisted schema whose file was left for nobody', () => {
  it('says nothing and leaves the others alone when there is no file', async () => {
    const room = await enterShop();

    await unlistOrders(room);
    const others = Object.entries(await room.folder.snap()).filter(([path]) =>
      OTHERS.includes(path),
    );

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toBeNull();
    expect(others).toHaveLength(OTHERS.length);
    expect(await room.folder.snap()).toMatchObject(Object.fromEntries(others));
  });

  it('says nothing and leaves an outsider that has the path by its own record', async () => {
    const room = await enterShop();
    const outsider = { id: 'sch_z', name: 'Чужая', file: ORDERS.file };
    const content = whole(outsider.id, outsider.name);

    await unlistOrders(room);
    await room.folder.put(ORDERS.file, content);
    await room.folder.edit((entries) => [...entries, outsider]);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toBeNull();
    expect(await room.folder.get(ORDERS.file)).toBe(content);
    expect(await room.folder.entries()).toContainEqual(outsider);
  });
});

describe('the contracts file of an unlisted schema', () => {
  it.each([
    ['goes when it is of the deleted one', contracts(ORDERS.id), null],
    ['stays when it is of another one', contracts(PAYMENTS.id), contracts(PAYMENTS.id)],
    ['stays when nobody can tell whose it is', '{ not json', '{ not json'],
  ])('%s', async (_name, content, expected) => {
    const room = await enterUnlisted();

    await room.folder.put(ORDERS_CONTRACTS, content);
    const schemaFile = await room.folder.get(ORDERS.file);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    const files = await room.folder.snap();

    expect(files[ORDERS_CONTRACTS] ?? null).toBe(expected);
    expect(await room.folder.get(ORDERS.file)).toBe(schemaFile);
  });
});
