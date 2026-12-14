import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../distributions/kontour-default/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('listings.json', root), 'utf8'));
const short = (text, limit) => typeof text === 'string' && text.trim() && text.length <= limit;

for (const { id, showcase } of catalog.plugins) {
  if (!showcase) continue;
  assert.match(id, /^[a-z0-9-]+$/);
  assert(short(showcase.alt, 160) && short(showcase.setup, 240), id);
  assert(showcase.steps.length >= 2 && showcase.steps.length <= 4, id);
  for (const step of showcase.steps)
    assert(short(step.title, 60) && short(step.detail, 180), id);

  const image = readFileSync(new URL('art/' + id + '.webp', root));
  assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8 ');
  assert.equal(image.readUInt32LE(4), image.length - 8);
  assert.equal(image.readUInt16LE(26), 960);
  assert.equal(image.readUInt16LE(28), 400);
  assert(image.length <= 48 * 1024, id);
  showcase.cover = image.toString('base64');
}

const output = JSON.stringify(catalog, null, 2) + '\n';
const file = new URL('manifest.json', root);
assert(Buffer.byteLength(output) <= 1024 * 1024, 'Catalog exceeds one MiB');
if (process.argv.includes('--check')) {
  assert(readFileSync(file, 'utf8') === output, 'Rebuild with npm run catalog');
} else {
  writeFileSync(file, output);
}
