import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, resolve } from 'node:path';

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

export function verifyAppLinks(applicationId, certificates, androidLinks, webLinks) {
  assert.deepEqual(webLinks, androidLinks, 'Android and Web App Links differ');
  const signers = [...certificates.matchAll(
    /^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})$/gim,
  )];
  assert.equal(signers.length, 1, 'Expected one verified APK signer');
  const fingerprint = signers[0][1].toUpperCase().match(/../g).join(':');
  assert.ok(Array.isArray(androidLinks) && androidLinks.some(({ relation, target }) =>
    Array.isArray(relation) && relation.includes('delegate_permission/common.handle_all_urls') &&
    target?.namespace === 'android_app' && target.package_name === applicationId &&
    Array.isArray(target.sha256_cert_fingerprints) &&
    target.sha256_cert_fingerprints.includes(fingerprint)
  ), 'App Links must authorize the APK package and signing certificate');
}

// Invoke the SDK jar directly so Windows does not require a shell to run apksigner.bat.
function verifySignature(apk) {
  const folders = process.env.AAPT2
    ? [dirname(process.env.AAPT2)]
    : (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const jar = folders.map(folder => resolve(folder, 'lib/apksigner.jar')).find(path =>
    existsSync(path)
  );
  assert.ok(jar, 'Set AAPT2 to the SDK Build Tools executable beside lib/apksigner.jar');
  const executable = process.platform === 'win32' ? 'java.exe' : 'java';
  const java = process.env.JAVA_HOME
    ? resolve(process.env.JAVA_HOME, 'bin', executable)
    : executable;
  return execFileSync(java, ['-jar', jar, 'verify', '--print-certs', apk], { encoding: 'utf8' });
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
  verifyAppLinks(
    result.applicationId,
    verifySignature(apk),
    JSON.parse(read(android, 'assetlinks.json')),
    JSON.parse(read(web, 'public/.well-known/assetlinks.json')),
  );
  console.log('Verified APK version, checksum, signature and App Links', result);
}
