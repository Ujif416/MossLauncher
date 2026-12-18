const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadCover } = require('../src/main/trade-art');
const manifest = require('../src/shared/trade-art.json');
const art = path.resolve(__dirname, '../assets/mosslauncher-complete/trade');

test('all shop products have distinct IDs and verified offline artwork', async () => {
  const { products } = await import('../src/renderer/trade-catalog.js');
  assert.equal(products.length, 57);
  assert.equal(new Set(products.map(row=>row.product)).size, products.length);
  assert.equal(new Set(products.map(row=>row.sku)).size, products.length);
  for (const row of products) {
    assert.match(row.product, /^[a-z0-9]{24}$/);
    assert.ok(row.price > 0 && row.description && row.name && row.term);
    const name = row.sku + '.png';
    const bytes = await loadCover(name, path.join(art, name), () => assert.fail('unexpected network request'));
    assert.equal(bytes.subarray(1,4).toString(), 'PNG');
  }
});

test('mirror accepts only matching PNGs under the pinned object key', async () => {
  const name = 'patron.png';
  const file = path.join(art, name);
  const missing = path.join(art, 'missing.png');
  const data = fs.readFileSync(file);
  const bytes = await loadCover(name, missing, (url, opts) => {
    assert.equal(new URL(url).hostname, 's3.twcstorage.ru');
    assert.ok(url.endsWith('/launcher/trade/' + manifest[name] + '.png'));
    assert.equal(opts.redirect, 'error');
    return new Response(data);
  });
  assert.deepEqual(bytes, data);
  await assert.rejects(loadCover(name, missing, () => new Response('broken')), /checksum/);
  await assert.rejects(loadCover('unknown.png',file), /Unknown/);
});
