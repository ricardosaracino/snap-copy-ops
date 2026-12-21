import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const version = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const nginx = readFileSync(new URL('../config/snapcopy.conf', import.meta.url), 'utf8');
const api = parseEnv(readFileSync(new URL('../config/.env.example', import.meta.url), 'utf8'));
const web = parseEnv(readme.match(/^```dotenv\n([\s\S]*?)^```$/m)?.[1] ?? '');

test('links and stages each server file without copying over the running configuration', () => {
  assert.doesNotMatch(readme, /^```nginx|^MAILTRAP_API_TOKEN=/m);
  for (const [file, destination] of [
    ['config/.env.example', '/root/snapcopy.env.next'],
    ['config/snapcopy.conf', '/etc/nginx/conf.d/snapcopy.conf.next'],
  ]) {
    assert.ok(readme.includes(`](${file})`), file);
    assert.ok(readme.includes(`scp ${file} root@ssh.snapcopy.cc:${destination}\n`), file);
  }
});

test('documents the release and its public API base', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(readme.includes(`[${version}](VERSION)`));
  assert.equal(web.API_BASE_URL, `/api/v${version.split('.')[0]}`);
  assert.ok(readme.includes(`https://snapcopy.cc${web.API_BASE_URL}`));
});

test('documents one site with the same public root and upstream as the environment', () => {
  assert.deepEqual(web, { API_BASE_URL: '/api/v2' });
  assert.ok(nginx.includes(`root ${api.WEB_ROOT};`));
  assert.ok(nginx.includes(`location ^~ ${web.API_BASE_URL}/ {`));
  assert.ok(nginx.includes(`proxy_pass http://127.0.0.1:${api.PORT}/;`));
  assert.ok(nginx.includes(`proxy_pass http://127.0.0.1:${api.PORT};`));
  assert.ok(api.MAILTRAP_API_TOKEN === 'your-mailtrap-api-token', 'Use a placeholder token');
  assert.equal(api.UPLOAD_RETENTION_MINUTES, '60');
});

test('substitutes the matching CSP nonce in each HTML entry point', () => {
  assert.ok(nginx.includes("'nonce-$request_id'"));
  const filter = "sub_filter '__SNAP_COPY_CSP_NONCE__' $request_id;";
  assert.equal(nginx.split(filter).length - 1, 3);

  for (const path of ['= /index.html', '= /index.csr.html', '~ ^/privacy-policy']) {
    const start = nginx.indexOf(`location ${path}`);
    assert.notEqual(start, -1, path);
    const location = nginx.slice(start, nginx.indexOf('\n  }', start));
    assert.ok(location.includes('sub_filter_once off;'), path);
    assert.ok(location.includes(filter), path);
    assert.ok(location.includes('gzip_static off;'), path);
  }
});

test('forwards sender credentials and the API clock without caching transfer requests', () => {
  const proxy = nginx.split(`location ^~ ${web.API_BASE_URL}/ {`)[1].split('location ~')[0];
  for (const directive of [
    'proxy_set_header Authorization $http_authorization;',
    'proxy_pass_header Transfer-Expires-At;',
    'proxy_pass_header Date;',
    'proxy_cache off;',
    'proxy_intercept_errors off;',
    'proxy_request_buffering off;',
    'proxy_buffering off;',
    'access_log off;',
  ]) {
    assert.ok(proxy.includes(directive), directive);
  }
});

test('rejects unversioned and unsupported API paths before the app shell', () => {
  assert.match(nginx, /location \^~ \/api\/ \{\s*access_log off;\s*return 404;\s*\}/);
});

test('reserves the larger request body limit for both upload routes', () => {
  const sizes = [...nginx.matchAll(/client_max_body_size (\d+m);/g)].map((m) => m[1]);
  assert.deepEqual(sizes, ['1m', '102m']);
  const upload = nginx.match(/location ~ (\S+) \{\s*client_max_body_size 102m;/);
  assert.ok(upload);
  const pattern = new RegExp(upload[1]);
  for (const prefix of [web.API_BASE_URL, `${web.API_BASE_URL}/secure`]) {
    assert.ok(pattern.test(`${prefix}/upload/id`));
    assert.ok(!pattern.test(`${prefix}/upload/id/file`));
    assert.ok(!pattern.test(`${prefix}/transfer/id`));
  }
  for (const path of ['/api/upload/id', '/api/v20/upload/id', '/v2/upload/id', '/api/v2/mail']) {
    assert.ok(!pattern.test(path), path);
  }
  assert.ok(nginx.includes(`rewrite ^${web.API_BASE_URL}/(.*)$ /$1 break;`));
});

test('keeps local links and sections referenced by the app READMEs available', () => {
  const headings = [...readme.matchAll(/^#{2,4} (.+)$/gm)].map((match) =>
    match[1].toLowerCase().replaceAll(' ', '-'),
  );
  for (const [, link] of readme.matchAll(/\]\(([^)]+)\)/g)) {
    if (link.startsWith('#')) {
      assert.ok(headings.includes(link.slice(1)), link);
    } else if (!link.startsWith('https://')) {
      assert.ok(existsSync(new URL(`../${link}`, import.meta.url)), link);
    }
  }
  for (const id of [
    'production-layout',
    'api-environment',
    'cors-and-transfer-headers',
    'rocky-linux-9',
    'nginx-reference-configuration',
    'csp-compatibility',
    'static-asset-caching',
    'deploy-the-api',
    'deploy-the-web-app',
    'verify-and-roll-back',
    'public-metadata-and-android-app-links',
  ]) {
    assert.ok(headings.includes(id), id);
  }
});
