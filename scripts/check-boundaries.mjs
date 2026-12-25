import assert from 'node:assert/strict';
import { readFileSync, realpathSync, readdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import ts from 'typescript';
import { checkExperiences } from './check-experiences.mjs';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const plugins = json('distributions/kontour-default/manifest.json').plugins;
assert.equal(new Set(plugins.map(row => row.id)).size, plugins.length);
for (const { source, version } of plugins) {
  assert.match(source, /^https:\/\/github\.com\/kontourai\/[a-z0-9-]+\.git#(?:[a-z0-9-]+-)?v\d+\.\d+\.\d+$/);
  assert(source.endsWith('v' + version), 'Catalog version and Git tag differ');
}

const allowed = new Set([
  '@kontourai/station-contracts/knowledge-store',
  '@kontourai/console-ui',
  '@kontourai/station-sdk',
  '@kontourai/station-sdk/client',
  '@kontourai/ui/react',
  '@tanstack/react-query',
  'react',
]);
for (const folder of ['plugins', 'templates']) {
  for (const name of readdirSync(folder)) checkPackage(folder, name);
}

function checkPackage(folder, name) {
  const dir = realpathSync(folder + '/' + name);
  const manifest = json(dir + '/plugin.json');
  assert.equal(manifest.name, name);
  if (folder === 'plugins') {
    const listing = plugins.find(row => row.id === name);
    assert(listing, 'Missing catalog entry: ' + name);
    assert.equal(listing.version, manifest.version);
    assert.equal(listing.source, 'https://github.com/kontourai/station-plugins.git#' + name + '-v' + manifest.version);
  }
  const station = manifest.extensions?.['io.kontourai.station'];
  const workspace = station?.entrypoint !== undefined;
  if (manifest.$schema === 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json' && !workspace) {
    checkExperiences(dir, manifest);
    return;
  }
  assert.equal(manifest.version, json(dir + '/package.json').version);
  const root = dir + '/src';
  const entrypoint = workspace ? station.entrypoint : manifest.entrypoint;
  assert(realpathSync(resolve(dir, entrypoint)).startsWith(root + sep));
  const files = readdirSync(root, {recursive:true, withFileTypes:true});
  for (const entry of files) {
    const path = resolve(entry.parentPath, entry.name);
    assert(!entry.isSymbolicLink(), 'Plugin source must be self-contained: ' + path);
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(path)) continue;
    const ast = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
    const test = path.includes('/__tests__/');
    const check = spec => {
      assert(spec && ts.isStringLiteralLike(spec), 'Use a literal import in ' + path);
      const id = spec.text;
      if (id.startsWith('./') || id.startsWith('../')) {
        const target = resolve(dirname(path), id);
        assert(target === dir + '/plugin.json' || target.startsWith(root + sep), 'Import escapes the plugin: ' + id);
      } else {
        assert(allowed.has(id) || (test && ['vitest','@testing-library/react'].includes(id)), path + ' imports ' + id);
      }
    };
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier) check(node.moduleSpecifier);
      } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        check(node.arguments[0]);
      } else if (ts.isImportTypeNode(node)) {
        check(node.argument.literal);
      } else if (ts.isExternalModuleReference(node)) {
        check(node.expression);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  console.log('Checked public imports and package identity for', name);
}
