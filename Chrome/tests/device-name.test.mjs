import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../ZMRD-HAUS-Connect/device-name.js', import.meta.url), 'utf8');
const { deviceNameProvider } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('Chrome name is uppercase, stable and shared by concurrent requests', async () => {
  let saved = {}, writes = 0, generated = 0;
  const store = { async get() { return saved; }, async set(value) { writes++; saved = value; } };
  const name = deviceNameProvider(store, () => { generated++; return 'abc12345-6789-1234-1234-123456789012'; });
  assert.deepEqual(await Promise.all([name(), name()]), ['[ CHROME ] :: ABC123456789', '[ CHROME ] :: ABC123456789']);
  assert.equal(writes, 1);
  assert.equal(generated, 1);
  assert.equal(await deviceNameProvider(store, () => { throw Error('unexpected generation'); })(), '[ CHROME ] :: ABC123456789');
});

test('a failed save can be retried without caching an unpersisted identifier', async () => {
  let calls = 0;
  const store = { async get() { return {}; }, async set() { if (++calls === 1) throw Error('storage'); } };
  const name = deviceNameProvider(store, () => '12345678-ABCD-1234-1234-123456789012');
  await assert.rejects(name(), /storage/);
  assert.equal(await name(), '[ CHROME ] :: 12345678ABCD');
});
