import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyAppLinks, verifyRelease } from './check-apk.mjs';

const gradle = `applicationId = "cc.snapcopy.app"
  versionCode = 19
  versionName = "2.2.0"`;
const packageLine =
  "package: name='cc.snapcopy.app' versionCode='19' versionName='2.2.0' compileSdkVersion='37'";
const digest = 'f'.repeat(64);
const checksum = digest + '  snapcopy.apk\r\n';

test('checks the APK application ID, version and exact SHA-256 file', () => {
  const result = verifyRelease(gradle, packageLine, checksum, digest);
  assert.equal(result.versionCode, '19');
  for (const invalid of ['', packageLine.replace('19', '16'), packageLine.replace('2.2.0', '2.0.4'),
    packageLine.replace('cc.snapcopy.app', 'cc.snapcopy.debug')]) {
    assert.throws(() => verifyRelease(gradle, invalid, checksum, digest), /source version/);
  }
  assert.throws(() => verifyRelease('', packageLine, checksum, digest), /settings/);
  assert.throws(() => verifyRelease(gradle, packageLine, checksum, 'e'.repeat(64)), /checksum/);
});

test('matches the verified APK signer to the Android package in both App Links files', () => {
  const app = 'cc.snapcopy.app';
  const cert = 'Signer #1 certificate SHA-256 digest: ' + 'ab'.repeat(32) + '\r\n';
  const target = {
    namespace: 'android_app',
    package_name: app,
    sha256_cert_fingerprints: [Array(32).fill('AB').join(':')],
  };
  const relation = ['delegate_permission/common.handle_all_urls'];
  const links = [{ relation, target }];
  verifyAppLinks(app, cert, links, structuredClone(links));
  assert.throws(() => verifyAppLinks(app, cert, links, []), /differ/);
  for (const output of ['', cert + cert, cert.replace('SHA-256', 'SHA-1')]) {
    assert.throws(() => verifyAppLinks(app, output, links, links), /one verified/);
  }
  for (const invalid of [
    [],
    [{ relation: [], target }],
    [{ relation, target: { ...target, package_name: 'cc.snapcopy.debug' } }],
    [{ relation, target: { ...target, namespace: 'web' } }],
    [{ relation, target: { ...target, sha256_cert_fingerprints: ['AB'] } }],
  ]) {
    assert.throws(() => verifyAppLinks(app, cert, invalid, invalid), /must authorize/);
  }
});
