import { buildPlugin } from '@kontourai/station-shared/build';

const result = await buildPlugin(process.cwd(), 'production');
if (!result.built) throw new Error('Missing Project Board entrypoint.');
console.log('Built', result.bundlePath);
