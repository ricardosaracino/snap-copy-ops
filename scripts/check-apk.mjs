import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function verifyRelease(gradle, badging, checksum, digest) {
  const expected = {
    applicationId: gradle.match(/^\s*applicationId\s*=\s*"([^"]+)"/m)?.[1],
    versionName: gradle.match(/^\s*versionName\s*=\s*"([^"]+)"/m)?.[1],
    versionCode: gradle.match(/^\s*versionCode\s*=\s*(\d+)\s*$/m)?.[1],
  };
  assert.ok(Object.values(expected).every(Boolean), 'Cannot read Android release settings');
  const line = badging.match(/^package: (.*)$/m)?.[1] ?? '';
  const actual = {
    applicationId: line.match(/\bname='([^']+)'/)?.[1],
    versionName: line.match(/\bversionName='([^']+)'/)?.[1],
    versionCode: line.match(/\bversionCode='(\d+)'/)?.[1],
  };
  assert.deepEqual(actual, expected, 'The published APK does not match the Android source version');
  assert.equal(checksum.trim(), digest + '  snapcopy.apk', 'The published APK checksum is stale');
  return actual;
}

if (import.meta.main) {
  const [, , android = '../snap-copy-android', web = '../snap-copy-web'] = process.argv;
  const read = (root, path) => readFileSync(resolve(root, path), 'utf8');
  const folder = resolve(android, 'releases/latest/download');
  const apk = resolve(folder, 'snapcopy.apk');
  const tool = process.env.AAPT2 || 'aapt2';
  const badging = execFileSync(tool, ['dump', 'badging', apk], { encoding: 'utf8' });
  const result = verifyRelease(
    read(android, 'app/build.gradle.kts'),
    badging,
    read(folder, 'snapcopy.apk.sha256'),
    createHash('sha256').update(readFileSync(apk)).digest('hex'),
  );
  assert.deepEqual(
    JSON.parse(read(web, 'public/.well-known/assetlinks.json')),
    JSON.parse(read(android, 'assetlinks.json')),
    'Android and Web must publish the same verified link configuration',
  );
  console.log('Verified APK version, checksum and App Links settings', result);
}
