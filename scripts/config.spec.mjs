import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const storageGuide = readFileSync(new URL('../handoffs/sqlite-wal.md', import.meta.url), 'utf8');
const version = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const nginx = readFileSync(new URL('../snapcopy.conf', import.meta.url), 'utf8');
const unit = readFileSync(new URL('../snapcopy-api.service', import.meta.url), 'utf8');
const serviceSettings = unit.split('[Service]\n')[1]?.split('\n[')[0].split('\n') ?? [];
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
  for (const file of ['api.env', 'snapcopy-api.service', 'snapcopy.conf']) {
    assert.ok(readme.includes(`](${file})`), file);
  }
  assert.ok(api.MAILTRAP_API_TOKEN === tokenPlaceholder, 'Keep the Mailtrap placeholder');
});

test('keeps SSH commands intact in CMD, PowerShell and Bash', () => {
  const chains = { cmd: [], bash: [] };
  for (const [, shell, block] of readme.matchAll(/^```(.*)\n([\s\S]*?)^```$/gm)) {
    if (!/^(ssh|scp) /m.test(block)) continue;
    const chained = / &&(?: \^)?$/m.test(block);
    const separator = shell === 'cmd' ? ' && ^\n' : ' &&\n';
    const steps = block.trimEnd().split(chained ? separator : '\n');
    if (chained) {
      assert.ok(shell === 'cmd' || shell === 'bash');
      assert.ok(steps.length > 1, `Invalid ${shell} continuation`);
      chains[shell].push(steps);
    } else {
      assert.equal(shell, 'cmd');
    }
    for (const step of steps) {
      if (step.startsWith('ssh ')) {
        assert.match(step, /^ssh root@ssh\.snapcopy\.cc "[^"$`%\n]+"$/);
      } else {
        assert.match(step, /^scp [^&^\n]+ root@ssh\.snapcopy\.cc:\/\S+$/);
      }
    }
  }
  assert.deepEqual(chains.bash, chains.cmd);
});

test('keeps the production API environment separate from the build directory', () => {
  const layout = readme.split('## Production layout\n')[1].split('\n### ')[0];
  assert.match(layout, /\[API environment template\]\(api\.env\)\s*\| `\/etc\/snapcopy\/api\.env`/);
  const runtime = readme.split('## API environment\n')[1].split('\n### ')[0];
  for (const setting of [
    'WorkingDirectory=/opt/snapcopy/api',
    'EnvironmentFile=/etc/snapcopy/api.env',
  ]) {
    assert.ok(runtime.includes(setting), setting);
    assert.ok(serviceSettings.includes(setting), setting);
  }
  const setup = deploymentSection('Deploy the Environment');
  assert.match(setup, /cd \/etc\/snapcopy && test ! -e api\.env .*install -m 0600 .* api\.env"/);
  assert.doesNotMatch(readme, /\/opt\/snapcopy\/api\/\.env\b/);
});

test('checks the API service account, startup, restart policy and access restrictions', () => {
  assert.match(unit, /^After=network\.target$/m);
  for (const setting of [
    'Type=simple',
    'User=snapcopy',
    'Group=snapcopy',
    'ExecStart=/usr/bin/node dist/main.js',
    'Restart=always',
    'RestartSec=5',
    'NoNewPrivileges=true',
    'PrivateTmp=true',
    'ProtectSystem=strict',
    'ProtectHome=true',
  ]) {
    assert.ok(serviceSettings.includes(setting), setting);
  }
  assert.match(unit, /^\[Install\]\nWantedBy=multi-user\.target$/m);
});

test('backs up each file before SCP, validates it and documents rollback', () => {
  const host = 'root@ssh.snapcopy.cc';
  const rollback = readme.split('### Roll back\n')[1].split('\n## ')[0];
  const unitCheck = 'systemd-analyze verify ./snapcopy-api.service && systemctl daemon-reload';
  for (const [heading, file, dir, service, check] of [
    [
      'Deploy the Environment', 'api.env', '/etc/snapcopy', 'snapcopy-api',
      `! grep -q ${tokenPlaceholder} api.env`,
    ],
    [
      'Deploy the API service', 'snapcopy-api.service', '/etc/systemd/system', 'snapcopy-api',
      unitCheck,
    ],
    ['Deploy Nginx', 'snapcopy.conf', '/etc/nginx/conf.d', 'nginx', 'nginx -t'],
  ]) {
    const ssh = `ssh ${host} "cd ${dir} &&`;
    const backup = `test -s ${file} && rm -f -- ${file}.bak && cp -p ${file} ${file}.bak`;
    const upload = `scp ${file} ${host}:${dir}/${file}`;
    const restart = `service ${service} restart && service ${service} status --no-pager --lines=0`;
    const deploy = [
      `${ssh} ${backup}"`,
      upload,
      `${ssh} test -s ${file} && ${check} && ${restart}"`,
    ].join(' && ^\n');
    assert.ok(deploymentSection(heading).includes(deploy), file);
    const restore = `${ssh} cp -p ${file}.bak ${file}`;
    const checks = file === 'api.env' ? [] : [check];
    assert.ok(rollback.includes([restore, ...checks, restart].join(' && ')), file);
  }
});

test('deploys each build to its live directory after refreshing its backup', () => {
  for (const [app, parent, dir, files] of [
    ['API', '/opt/snapcopy', 'api', 'dist package.json package-lock.json'],
    ['web app', '/var/www', 'snapcopy', 'dist/snap-copy-web/browser/.'],
  ]) {
    const section = deploymentSection(`Deploy the ${app}`);
    const entry = app === 'API' ? 'dist/main.js' : 'index.html';
    const check = `cd ${parent} && test -s ${dir}/${entry} && test ! -L ${dir}`;
    const backup = `${check} && rm -rf -- ${dir}.bak && cp -a ${dir} ${dir}.bak`;
    const upload = `scp -r ${files} root@ssh.snapcopy.cc:${parent}/${dir}/`;
    const steps = app === 'API'
      ? [
        backup, 'service snapcopy-api stop', upload,
        'test -s dist/openapi.yaml',
        'test -s dist/database/install.js',
        'test -s dist/database/sqlite.worker.js',
        'chmod -R a+rX dist && SCARF_ANALYTICS=false npm ci --omit=dev --ignore-scripts',
        '**2. Reset storage on every API deployment.**',
        '**3. Start and verify.**',
        'service snapcopy-api start && service snapcopy-api status --no-pager --lines=0',
      ]
      : [backup, 'cd /var/www && find snapcopy -xdev -mindepth 1 -delete', upload];
    let position = -1;
    for (const step of ['\nnpm run check\n', ...steps]) {
      const index = section.indexOf(step);
      assert.ok(index > position, `${app}: missing or out of order: ${step}`);
      position = index;
    }
  }
});

test('serves and verifies the browser build directly in the Snap Copy web root', () => {
  assert.equal(api.WEB_ROOT, '/var/www/snapcopy/');
  assert.match(readme, /^\| Web root +\| `\/var\/www\/snapcopy\/`/m);
  const verify = readme.split('### Verify the web files\n')[1].split('\n### ')[0];
  const checks = verify.split('\n').filter((line) => line.startsWith('ssh '));
  assert.ok(checks.length > 0);
  for (const check of checks) {
    assert.ok(check.includes(`cd ${api.WEB_ROOT} &&`), check);
  }
  const rollback = readme.split('### Roll back\n')[1].split('\n## ')[0];
  const restore = 'cd /var/www && test -s snapcopy.bak/index.html && test ! -L snapcopy && '
    + 'find snapcopy -xdev -mindepth 1 -delete && cp -a snapcopy.bak/. snapcopy/';
  assert.ok(rollback.includes(restore));
});

test('documents the release and its public API base', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(readme.includes(`[${version}](VERSION)`));
  assert.equal(web.API_BASE_URL, `/api/v${version.split('.')[0]}`);
  assert.ok(readme.includes(`https://snapcopy.cc${web.API_BASE_URL}`));
});

test('keeps SQLite and both upload roots separate under the writable service path', () => {
  const storage = '/var/lib/snapcopy';
  assert.ok(serviceSettings.includes(`ReadWritePaths=${storage}`));
  const root = `${storage}/v${version.split('.')[0]}`;
  assert.equal(api.UPLOAD_DIR, `${root}/uploads`);
  assert.equal(api.SECURE_UPLOAD_DIR, `${root}/secure-uploads`);
  assert.equal(api.NODE_ENV, 'production');
  assert.equal(api.DATABASE_PATH, `${root}/database/snapcopy.db`);
  assert.ok(storageGuide.includes(api.DATABASE_PATH));
  assert.ok(readme.includes(`DATABASE_PATH=${api.DATABASE_PATH}`));
  const paths = `${api.UPLOAD_DIR} ${api.SECURE_UPLOAD_DIR} ${root}/database`;
  for (const command of ['install -d', 'df -h']) {
    assert.ok(readme.split('\n').some((line) => line.includes(command) && line.includes(paths)));
  }
});

test('checks every private directory before the offline reset and runs the installer last', () => {
  const reset = storageGuide.split('## 2. Roll out the storage layer')[1].split('## 3.')[0];
  let position = -1;
  for (const step of [
    'ActiveState --value) == inactive',
    '--property=User=snapcopy',
    '--property=Group=snapcopy',
    '--property=WorkingDirectory=/opt/snapcopy/api',
    '--property=EnvironmentFile=/etc/snapcopy/api.env',
    'base=/var/lib/snapcopy/v2',
    '$UPLOAD_DIR == "$base/uploads"',
    '$SECURE_UPLOAD_DIR == "$base/secure-uploads"',
    '$DATABASE_PATH == "$base/database/snapcopy.db"',
    'dirs=("$base/uploads" "$base/secure-uploads" "$base/database")',
    'realpath -e -- "$dir"',
    'snapcopy:snapcopy:700',
    '/proc/self/mountinfo',
    'done',
    'find "$dir" -xdev -mindepth 1 -delete',
    '[[ -z $leftover ]]',
    'exec /usr/bin/node dist/database/install.js',
  ]) {
    const index = reset.indexOf(step, position + 1);
    assert.ok(index > position, `Missing or out of order in reset: ${step}`);
    position = index;
  }
  assert.doesNotMatch(unit, /db:init|install\.js|ExecStartPre|\b(rm|find)\b/);
});

test('requires the clean deployment procedure before starting a restored API build', () => {
  const rollback = readme.split('### Roll back\n')[1].split('**Web app.**')[0];
  for (const asset of ['main.js', 'database/install.js', 'database/sqlite.worker.js', 'openapi.yaml']) {
    const check = rollback.indexOf('test -s api.bak/dist/' + asset);
    assert.ok(check >= 0 && check < rollback.indexOf('service snapcopy-api stop'), asset);
  }
  assert.ok(rollback.includes('service snapcopy-api stop'));
  assert.ok(rollback.includes('repeat **steps 2 and 3**'));
  assert.ok(rollback.includes('[Deploy the API](#deploy-the-api)'));
  assert.doesNotMatch(rollback, /service snapcopy-api (re)?start/);
  const stage = deploymentSection('Deploy the API').split('**2. Reset storage')[0];
  assert.doesNotMatch(stage, /service snapcopy-api (re)?start/);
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

test('forwards only the bare event upgrade and keeps private routes out of access logs', () => {
  assert.equal(api.EVENT_ORIGINS, 'https://snapcopy.cc');
  assert.ok(nginx.includes("connect-src 'self' wss://snapcopy.cc;"));
  assert.match(nginx, /map "\$request_uri:\$http_upgrade" \$snap_upgrade \{\s*default "";\s*"\/api\/v2\/events:websocket" websocket;\s*\}/);
  assert.match(nginx, /map \$snap_upgrade \$snap_connection \{\s*default "";\s*websocket upgrade;\s*\}/);
  const proxy = nginx.split('location ^~ /api/v2/ {')[1].split('location ~')[0];
  for (const directive of [
    'proxy_http_version 1.1;',
    'proxy_set_header Upgrade $snap_upgrade;',
    'proxy_set_header Connection $snap_connection;',
    'proxy_set_header X-Forwarded-Proto $scheme;',
  ]) {
    assert.ok(proxy.includes(directive), directive);
  }
  assert.match(nginx.split('location / {')[0], /access_log off;/);
  assert.doesNotMatch(nginx, /access_log (?!off;)/);
});

test('checks the packaged contract before a destructive schema 4 reset', () => {
  assert.ok(readme.includes('schema 4, WAL enabled'));
  assert.ok(storageGuide.includes('Initialized SQLite <engine>, schema 4'));
  const reset = storageGuide.split('## 2. Roll out the storage layer')[1].split('## 3.')[0];
  assert.ok(reset.indexOf('-r dist/database/sqlite.worker.js') > 0);
  assert.ok(reset.indexOf('-r dist/database/sqlite.worker.js') < reset.indexOf('find "$dir" -xdev'));
  assert.ok(reset.indexOf('-r dist/openapi.yaml') > 0);
  assert.ok(reset.indexOf('-r dist/openapi.yaml') < reset.indexOf('find "$dir" -xdev'));
  assert.ok(readme.includes('test -s api.bak/dist/openapi.yaml'));
  assert.ok(readme.includes('SCARF_ANALYTICS=false npm ci --omit=dev --ignore-scripts'));
  assert.ok(readme.includes('X-Snap-Copy-Claim'));
  assert.ok(readme.includes('X-Snap-Copy-Burn'));
});
