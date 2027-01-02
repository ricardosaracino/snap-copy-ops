import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyRelease } from './check-apk.mjs';

const gradle = `applicationId = "cc.snapcopy.app"
  versionCode = 19
  versionName = "2.2.0"`;
const packageLine = "package: name='cc.snapcopy.app' versionCode='19' versionName='2.2.0' compileSdkVersion='37'";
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
