import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';

const root = 'plugins/project-board';
const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
const result = await build({
  entryPoints: [join(root, manifest.entrypoint)],
  outfile: 'board.js',
  bundle: true,
  format: 'esm',
  target: 'es2020',
  jsx: 'automatic',
  minify: true,
  write: false,
  external: ['react', '@kontourai/station-sdk'],
});
const files = {
  'plugin.json':
    JSON.stringify({ ...manifest, entrypoint: 'board.js' }, null, 2) + '\n',
  'layout.json': readFileSync(join(root, 'layout.json'), 'utf8'),
  LICENSE: readFileSync(join(root, 'LICENSE'), 'utf8'),
};
for (const asset of result.outputFiles) {
  if (basename(asset.path) === 'board.js') {
    files['board.js'] = "import './board.css';\n" + asset.text;
  } else if (asset.path.endsWith('.css')) files['board.css'] = asset.text;
  else throw Error('Unexpected asset ' + asset.path);
}
if (!files['board.css'] || !files['board.js'])
  throw Error('Incomplete board package');
const dir = 'dist/project-board';
mkdirSync(dir, { recursive: true });
for (const [name, body] of Object.entries(files))
  writeFileSync(join(dir, name), body);
const artifact = JSON.stringify(files) + '\n';
writeFileSync('dist/project-board.json', artifact);
console.log(
  'project-board',
  manifest.version,
  createHash('sha256').update(artifact).digest('hex'),
);
