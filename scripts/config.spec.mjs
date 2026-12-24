import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const version = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const nginx = readFileSync(new URL('../snapcopy.conf', import.meta.url), 'utf8');
const api = parseEnv(readFileSync(new URL('../api.env', import.meta.url), 'utf8'));
const tokenPlaceholder = 'REPLACE_BEFORE_DEPLOY_DO_NOT_COMMIT';
const web = parseEnv(readme.match(/^```dotenv\n([\s\S]*?)^```$/m)?.[1] ?? '');

function deploymentSection(heading) {
  const deployment = readme.split('## Deployment\n')[1]?.split('\n## ')[0];
  const section = deployment?.split(`### ${heading}\n`)[1]?.split('\n### ')[0];
  assert.ok(section, `Missing deployment instructions for ${heading}`);
  return section;
}

test('links the server configuration and keeps credentials out of the API template', () => {
  assert.doesNotMatch(readme, /^```nginx|^MAILTRAP_API_TOKEN=/m);
  for (const file of ['api.env', 'snapcopy.conf']) {
    assert.ok(readme.includes(`](${file})`), file);
  }
  assert.ok(api.MAILTRAP_API_TOKEN === tokenPlaceholder, 'Keep the Mailtrap placeholder');
});

test('backs up each file before SCP and validates it before restarting the service', () => {
  const host = 'root@ssh.snapcopy.cc';
  for (const [source, dir, file, service, check] of [
    ['api.env', '/opt/snapcopy/api', '.env', 'snapcopy-api', `! grep -q ${tokenPlaceholder} .env`],
    ['snapcopy.conf', '/etc/nginx/conf.d', 'snapcopy.conf', 'nginx', 'nginx -t'],
  ]) {
    const heading = service === 'nginx' ? 'Deploy Nginx' : 'Deploy the Environment';
    const lines = deploymentSection(heading).split('\n');
    const upload = lines.indexOf(`scp ${source} ${host}:${dir}/${file} &&`);
    assert.ok(upload > 0, source);
    const ssh = `ssh ${host} 'cd ${dir} &&`;
    const backup = `test -s ${file} && rm -f -- ${file}.bak && cp -p ${file} ${file}.bak`;
    assert.equal(lines[upload - 1], `${ssh} ${backup}' &&`);
    const restart = `systemctl restart ${service} && systemctl is-active ${service}`;
    assert.ok(lines[upload + 1].includes(`${check} && ${restart}`), service);
    assert.ok(readme.includes(`${ssh} cp -p ${file}.bak ${file} &&`), file);
  }
});

test('deploys each build to its live directory after refreshing its backup', () => {
  for (const [app, parent, dir, files] of [
    ['API', '/opt/snapcopy', 'api', 'dist package.json package-lock.json'],
    ['web app', '/var/www/snapcopy', 'ui', 'dist/snap-copy-web/browser/.'],
  ]) {
    const section = deploymentSection(`Deploy the ${app}`);
    const backup = `rm -rf -- ${dir}.bak && cp -a ${dir} ${dir}.bak`;
    const upload = `scp -r ${files} root@ssh.snapcopy.cc:${parent}/${dir}/`;
    const steps = app === 'API'
      ? [backup, 'systemctl stop snapcopy-api', upload, 'npm ci --omit=dev', 'systemctl start']
      : [backup, upload];
    let position = -1;
    for (const step of ['\nnpm run check\n', ...steps]) {
      const index = section.indexOf(step);
      assert.ok(index > position, `${app}: missing or out of order: ${step}`);
      position = index;
    }
  }
});

test('documents the release and its public API base', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(readme.includes(`[${version}](VERSION)`));
  assert.equal(web.API_BASE_URL, `/api/v${version.split('.')[0]}`);
  assert.ok(readme.includes(`https://snapcopy.cc${web.API_BASE_URL}`));
});

test('keeps both upload directories under the API major version', () => {
  const root = `/var/lib/snapcopy/v${version.split('.')[0]}`;
  assert.equal(api.UPLOAD_DIR, `${root}/uploads`);
  assert.equal(api.SECURE_UPLOAD_DIR, `${root}/secure-uploads`);
  const paths = `${api.UPLOAD_DIR} ${api.SECURE_UPLOAD_DIR}`;
  for (const command of ['install -d', 'df -h']) {
    assert.ok(readme.split('\n').some((line) => line.includes(command) && line.includes(paths)));
  }
});

test('documents one site with the same public root and upstream as the environment', () => {
  assert.deepEqual(web, { API_BASE_URL: '/api/v2' });
  assert.ok(!('API_BASE_URL' in api));
  assert.ok(nginx.includes(`root ${api.WEB_ROOT};`));
  assert.ok(nginx.includes(`location ^~ ${web.API_BASE_URL}/ {`));
  assert.ok(nginx.includes(`proxy_pass http://127.0.0.1:${api.PORT};`));
  assert.equal(api.UPLOAD_RETENTION_MINUTES, '60');
});

test('documents only the four public settings and their API template values', () => {
  const section = readme.split('### Public transfer settings\n')[1].split('\n## ')[0];
  const rows = section.split('\n').filter((line) => line.startsWith('|')).slice(2);
  const settings = {
    maxFileBytes: 'MAX_FILE_BYTES',
    maxFilesPerTransfer: 'MAX_FILES_PER_TRANSFER',
    maxTransferBytes: 'MAX_TRANSFER_BYTES',
    uploadRetentionMinutes: 'UPLOAD_RETENTION_MINUTES',
  };
  const expected = Object.entries(settings).map(([field, key]) => {
    const value = Number(api[key]);
    assert.ok(Number.isSafeInteger(value) && value > 0, key);
    return [field, key, api[key]];
  });
  const documented = rows.map((row) =>
    row.replaceAll('`', '').split('|').slice(1, 4).map((cell) => cell.trim()),
  );
  assert.deepEqual(documented.sort(), expected.sort());
  assert.ok(readme.includes(`http://127.0.0.1:${api.PORT}/environment`));
  assert.ok(readme.includes(`https://snapcopy.cc${web.API_BASE_URL}/environment`));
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

test('keeps settings and transfers uncached and preserves API headers and errors', () => {
  const proxy = nginx.split(`location ^~ ${web.API_BASE_URL}/ {`)[1].split('location ~')[0];
  assert.ok(nginx.includes('add_header X-Content-Type-Options "nosniff" always;'));
  assert.doesNotMatch(proxy, /add_header|proxy_hide_header Cache-Control/i);
  for (const directive of [
    `proxy_pass http://127.0.0.1:${api.PORT}/;`,
    'proxy_set_header Authorization $http_authorization;',
    'proxy_pass_header Transfer-Expires-At;',
    'proxy_pass_header Date;',
    'proxy_hide_header X-Content-Type-Options;',
    'expires off;',
    'proxy_cache off;',
    'proxy_intercept_errors off;',
    'proxy_request_buffering off;',
    'proxy_buffering off;',
    'proxy_ignore_client_abort off;',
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
  assert.ok(!pattern.test(`${web.API_BASE_URL}/environment`));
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

test('fits the largest web upload with a Secure preview and multipart framing', () => {
  const mib = 1024 ** 2;
  const encryptedSize = (bytes) => bytes + 24 + 17 * Math.max(1, Math.ceil(bytes / mib));
  const preview = mib;
  const framing = 64 * 1024;
  const required = encryptedSize(Number(api.MAX_FILE_BYTES)) + encryptedSize(preview) + framing;
  const upload = nginx.match(/location ~ \S+ \{\s*client_max_body_size (\d+)m;/);
  assert.ok(upload && Number(upload[1]) * mib >= required);
  assert.ok(readme.includes(`${required.toLocaleString('en-US')} bytes per request`));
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
