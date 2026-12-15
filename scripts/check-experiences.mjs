import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function checkExperiences(dir, manifest) {
  const allowed = new Set([
    '$schema',
    'name',
    'description',
    'version',
    'author',
    'license',
    'extensions',
  ]);
  for (const key of Object.keys(manifest))
    assert(allowed.has(key), 'Unexpected package field ' + key);
  assert.deepEqual(Object.keys(manifest.extensions), ['io.kontourai.station']);
  const extension = manifest.extensions['io.kontourai.station'];
  assert.deepEqual(Object.keys(extension).sort(), [
    'experiences',
    'schemaVersion',
  ]);
  assert.equal(extension.schemaVersion, '1.0');
  for (const file of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    assert(!file.isSymbolicLink(), file.name);
    if (!file.isDirectory()) {
      assert(
        file.isFile() &&
          /^(?:LICENSE(?:-MIT)?|.+\.(?:json|md|yaml))$/.test(file.name),
        file.name,
      );
      assert(
        !['package.json', 'package-lock.json'].includes(file.name),
        file.name,
      );
    }
  }
  const entries = extension.experiences;
  assert(entries?.length > 0, 'Missing visual skills in ' + dir);
  const read = (path) => {
    const file = realpathSync(resolve(dir, path));
    assert(
      file.startsWith(dir + sep),
      'Reference escapes the package: ' + path,
    );
    return readFileSync(file);
  };
  const ids = new Set();
  const referenced = new Set();
  for (const entry of entries) {
    assert(!ids.has(entry.id), 'Repeated experience: ' + entry.id);
    ids.add(entry.id);
    assert.equal(
      entry.source,
      './io.kontourai.station/experiences/' + entry.id + '.json',
    );
    const definition = JSON.parse(read(entry.source));
    assert.equal(definition.id, entry.id);
    assert.equal(definition.schemaVersion, entry.version);
    assert(definition.skills.length > 0);
    const skills = new Set(definition.skills.map((skill) => skill.id));
    assert.equal(skills.size, definition.skills.length);
    for (const skill of definition.skills) {
      assert.equal(skill.path, './skills/' + skill.name + '/SKILL.md');
      assert.equal(
        createHash('sha256').update(read(skill.path)).digest('hex'),
        skill.sha256,
        skill.path,
      );
      for (const dependency of skill.dependsOn ?? [])
        assert(skills.has(dependency), dependency);
      referenced.add(skill.name);
    }
  }
  const skills = readdirSync(dir + '/skills').filter((name) =>
    existsSync(resolve(dir, 'skills', name, 'SKILL.md')),
  );
  assert.deepEqual(referenced, new Set(skills));
  console.log(
    manifest.name,
    ids.size,
    'experiences,',
    referenced.size,
    'pinned skills',
  );
}
