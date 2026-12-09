#!/usr/bin/env python3
"""
PromoterDesk deploy (paramiko + SFTP).

  python deploy/deploy.py              full deploy (build, upload, migrate, pm2, nginx, verify)
  python deploy/deploy.py --check      preflight only (no changes on the server)
  python deploy/deploy.py --no-build   reuse the existing frontend/dist

Reads deploy/deploy.config.json (SSH target, domain, paths) and backend/.env (database settings).
The server is shared: this script only touches {app_dir}, the pm2 process {pm2_name} and the nginx
site file realestate.conf. It never edits other sites/apps and aborts if nginx -t fails.
"""
import io, json, os, secrets, shlex, socket, subprocess, sys, tarfile, time
import paramiko

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = json.load(open(os.path.join(ROOT, 'deploy', 'deploy.config.json'), encoding='utf-8'))
APP = CFG['app_dir'].rstrip('/')
NAME = CFG['pm2_name']
PORT = int(CFG['api_port'])
DOMAIN = CFG['domain']
SITE_FILE = 'realestate.conf'


def log(msg):
    print(f'[deploy] {msg}', flush=True)


def read_env(path):
    env = {}
    for line in open(path, encoding='utf-8'):
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip()
    return env


class Remote:
    def __init__(self):
        self.c = paramiko.SSHClient()
        self.c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        self.c.connect(CFG['host'], port=CFG.get('port', 22), username=CFG['user'], password=CFG['password'], timeout=30)
        self.sftp = self.c.open_sftp()

    def run(self, cmd, check=True, quiet=False, timeout=900):
        _, out, err = self.c.exec_command(f'bash -lc {shlex.quote(cmd)}', timeout=timeout)
        code = out.channel.recv_exit_status()
        o, e = out.read().decode(errors='replace'), err.read().decode(errors='replace')
        if not quiet and o.strip():
            print(o.rstrip())
        if check and code != 0:
            raise RuntimeError(f'Remote command failed ({code}): {cmd}\n{e.strip() or o.strip()}')
        return code, o, e

    def exists(self, path):
        try:
            self.sftp.stat(path)
            return True
        except IOError:
            return False

    def read(self, path):
        with self.sftp.open(path) as f:
            return f.read().decode()

    def write(self, path, text, mode=0o644):
        with self.sftp.open(path, 'w') as f:
            f.write(text)
        self.sftp.chmod(path, mode)


def build_frontend():
    log('Building frontend (vite)...')
    npx = 'npx.cmd' if os.name == 'nt' else 'npx'
    subprocess.run([npx, 'vite', 'build'], cwd=os.path.join(ROOT, 'frontend'), check=True)


def make_bundle():
    buf = io.BytesIO()
    skip = {'node_modules', 'storage', '.env'}
    with tarfile.open(fileobj=buf, mode='w:gz') as tar:
        def add_tree(src, arc):
            for base, dirs, files in os.walk(src):
                dirs[:] = [d for d in dirs if d not in skip]
                for f in files:
                    if f in skip or f.endswith('.log'):
                        continue
                    full = os.path.join(base, f)
                    tar.add(full, arcname=os.path.join(arc, os.path.relpath(full, src)).replace('\\', '/'))
        add_tree(os.path.join(ROOT, 'backend'), 'backend')
        add_tree(os.path.join(ROOT, 'database'), 'database')
        add_tree(os.path.join(ROOT, 'frontend', 'dist'), 'web')
    return buf.getvalue()


def nginx_conf(web_root):
    return f"""# PromoterDesk — managed by deploy/deploy.py
server {{
    listen 80;
    listen [::]:80;
    server_name {DOMAIN};
    return 301 https://$host$request_uri;
}}

server {{
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name {DOMAIN};

    ssl_certificate     {CFG['ssl_cert']};
    ssl_certificate_key {CFG['ssl_key']};

    client_max_body_size 30m;
    root {web_root};
    index index.html;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml application/manifest+json;

    location /api/ {{
        proxy_pass http://127.0.0.1:{PORT};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }}

    location = /sw.js {{ add_header Cache-Control "no-cache"; try_files $uri =404; }}
    location = /manifest.webmanifest {{ add_header Cache-Control "no-cache"; try_files $uri =404; }}
    location /assets/ {{ add_header Cache-Control "public, max-age=31536000, immutable"; try_files $uri =404; }}
    location / {{ add_header Cache-Control "no-cache"; try_files $uri $uri/ /index.html; }}
}}
"""


def preflight(r):
    log('Preflight checks...')
    problems = []
    for tool in ('node', 'npm', 'pm2', 'nginx'):
        ver = 'nginx -v' if tool == 'nginx' else f'{tool} --version'
        code, o, _ = r.run(f'command -v {tool} && {ver} 2>&1 | head -1', check=False, quiet=True)
        if code:
            problems.append(f'{tool} not installed')
        else:
            log(f'  {tool}: {o.splitlines()[-1].strip()}')
    _, o, _ = r.run('node -p "process.versions.node.split(\'.\')[0]"', check=False, quiet=True)
    if o.strip().isdigit() and int(o.strip()) < 20:
        problems.append(f'Node {o.strip()} is too old (need 20+)')

    # Port must be free, or owned by our own pm2 process
    _, o, _ = r.run(f"ss -ltnp 'sport = :{PORT}' | tail -n +2", check=False, quiet=True)
    if o.strip():
        _, pl, _ = r.run('pm2 jlist', check=False, quiet=True)
        try:
            ours = [p for p in json.loads(pl or '[]') if p.get('name') == NAME]
        except ValueError:
            ours = []
        pids = {str(p.get('pid')) for p in ours}
        if not any(f'pid={pid},' in o for pid in pids):
            problems.append(f'Port {PORT} is already used by another process:\n{o.strip()}')
        else:
            log(f'  port {PORT}: in use by {NAME} (will reload)')
    else:
        log(f'  port {PORT}: free')

    for p in (CFG['ssl_cert'], CFG['ssl_key']):
        if not r.exists(p):
            problems.append(f'SSL file missing: {p}')
    _, o, _ = r.run(f"openssl x509 -in {CFG['ssl_cert']} -noout -enddate -ext subjectAltName 2>/dev/null", check=False, quiet=True)
    log('  cert: ' + ' '.join(o.split()))

    # Another site must not already claim this domain
    _, o, _ = r.run(f"grep -rlw 'server_name.*{DOMAIN}' /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null || true", check=False, quiet=True)
    others = [f for f in o.split() if not f.endswith(SITE_FILE)]
    if others:
        problems.append(f'{DOMAIN} is already configured in: {", ".join(others)}')

    try:
        ip = socket.gethostbyname(DOMAIN)
        log(f'  DNS {DOMAIN} -> {ip}' + ('' if ip == CFG['host'] else f'  (WARNING: not {CFG["host"]})'))
    except OSError:
        log(f'  DNS {DOMAIN}: does not resolve yet — site will work once the A record points to {CFG["host"]}')

    db = read_env(os.path.join(ROOT, 'backend', '.env'))
    code, _, _ = r.run(f"timeout 5 bash -c '</dev/tcp/{db['DB_SERVER']}/{db.get('DB_PORT', '1433')}'", check=False, quiet=True)
    log(f"  SQL Server {db['DB_SERVER']}:{db.get('DB_PORT', '1433')} reachable from server: {'yes' if code == 0 else 'NO'}")
    if code:
        problems.append('Database server not reachable from the deploy server')
    return problems


def production_env(r):
    local = read_env(os.path.join(ROOT, 'backend', '.env'))
    existing = {}
    if r.exists(f'{APP}/shared/.env'):
        existing = read_env_text(r.read(f'{APP}/shared/.env'))
    env = {
        'NODE_ENV': 'production', 'PORT': str(PORT), 'APP_NAME': local.get('APP_NAME', 'PromoterDesk'),
        'APP_URL': f'https://{DOMAIN}', 'CORS_ORIGINS': f'https://{DOMAIN}',
        'DB_SERVER': local['DB_SERVER'], 'DB_PORT': local.get('DB_PORT', '1433'), 'DB_USER': local['DB_USER'],
        'DB_PASSWORD': local['DB_PASSWORD'], 'DB_NAME': local['DB_NAME'], 'DB_ENCRYPT': local.get('DB_ENCRYPT', 'false'),
        # secrets are generated once on the server and kept across deploys (sessions + signed file links survive)
        'JWT_SECRET': existing.get('JWT_SECRET') or secrets.token_hex(48),
        'FILE_SECRET': existing.get('FILE_SECRET') or secrets.token_hex(48),
        'STORAGE_DIR': f'{APP}/shared/storage', 'MAX_UPLOAD_MB': local.get('MAX_UPLOAD_MB', '25'),
        'SUPERADMIN_EMAIL': local.get('SUPERADMIN_EMAIL', ''), 'SUPERADMIN_PASSWORD': local.get('SUPERADMIN_PASSWORD', ''),
        'SUPERADMIN_NAME': local.get('SUPERADMIN_NAME', 'Super Admin'),
    }
    for k, v in existing.items():  # keep server-only additions such as SMTP_*
        env.setdefault(k, v)
    return ''.join(f'{k}={v}\n' for k, v in env.items())


def read_env_text(text):
    env = {}
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip()
    return env


def deploy(r):
    rel = time.strftime('%Y%m%d%H%M%S')
    rdir = f'{APP}/releases/{rel}'
    log(f'Uploading release {rel}...')
    r.run(f'mkdir -p {rdir} {APP}/shared/storage && chmod 700 {APP}/shared')
    bundle = make_bundle()
    log(f'  bundle {len(bundle) / 1024 / 1024:.1f} MB')
    with r.sftp.open(f'{rdir}/bundle.tgz', 'wb') as f:
        f.set_pipelined(True)
        f.write(bundle)
    r.run(f'cd {rdir} && tar -xzf bundle.tgz && rm bundle.tgz')

    r.write(f'{APP}/shared/.env', production_env(r), 0o600)
    r.run(f'ln -sfn {APP}/shared/.env {rdir}/backend/.env')

    log('Installing backend dependencies...')
    r.run(f'cd {rdir}/backend && npm ci --omit=dev --no-audit --no-fund --loglevel=error', quiet=True)

    log('Running database migrations...')
    r.run(f'cd {rdir}/backend && node src/migrate.js')

    log('Switching current release...')
    r.run(f'ln -sfn {rdir} {APP}/current')

    _, pl, _ = r.run('pm2 jlist', quiet=True)
    if any(p.get('name') == NAME for p in json.loads(pl or '[]')):
        r.run(f'pm2 delete {NAME}', quiet=True)  # restart from the new path (cwd is resolved at start)
    r.run(f'cd {APP}/current/backend && pm2 start src/server.js --name {NAME} --time --max-memory-restart 400M', quiet=True)
    r.run('pm2 save', quiet=True)

    log('Configuring nginx site...')
    avail, enabled = '/etc/nginx/sites-available', '/etc/nginx/sites-enabled'
    if r.exists(avail) and r.exists(enabled):
        target = f'{avail}/{SITE_FILE}'
        backup = r.read(target) if r.exists(target) else None
        r.write(target, nginx_conf(f'{APP}/current/web'))
        r.run(f'ln -sfn {target} {enabled}/{SITE_FILE}')
    else:
        target = f'/etc/nginx/conf.d/{SITE_FILE}'
        backup = r.read(target) if r.exists(target) else None
        r.write(target, nginx_conf(f'{APP}/current/web'))
    code, o, e = r.run('nginx -t', check=False, quiet=True)
    if code:
        log('nginx -t FAILED — restoring previous site file, nginx not reloaded')
        if backup is None:
            r.run(f'rm -f {target} {enabled}/{SITE_FILE}', check=False)
        else:
            r.write(target, backup)
        raise RuntimeError(e or o)
    r.run('systemctl reload nginx')

    # keep the last 3 releases
    r.run(f'cd {APP}/releases && ls -1dt */ | tail -n +4 | xargs -r rm -rf', check=False)
    return rel


def verify(r):
    log('Verifying...')
    for _ in range(15):
        code, o, _ = r.run(f'curl -s http://127.0.0.1:{PORT}/api/v1/health', check=False, quiet=True)
        if code == 0 and '"ok":true' in o:
            break
        time.sleep(2)
    else:
        r.run(f'pm2 logs {NAME} --lines 40 --nostream', check=False)
        raise RuntimeError('API health check failed')
    log(f'  API: {o.strip()}')
    _, o, _ = r.run(f'curl -s -o /dev/null -w "%{{http_code}}" --resolve {DOMAIN}:443:127.0.0.1 https://{DOMAIN}/', check=False, quiet=True)
    log(f'  https://{DOMAIN}/ -> {o.strip()}')
    _, o, _ = r.run(f'curl -s --resolve {DOMAIN}:443:127.0.0.1 https://{DOMAIN}/api/v1/health', check=False, quiet=True)
    log(f'  https://{DOMAIN}/api/v1/health -> {o.strip()}')
    _, o, _ = r.run(f'curl -s -o /dev/null -w "%{{http_code}}" --resolve {DOMAIN}:443:127.0.0.1 https://{DOMAIN}/sw.js', check=False, quiet=True)
    log(f'  service worker -> {o.strip()}')


def main():
    args = set(sys.argv[1:])
    if '--check' not in args and '--no-build' not in args:
        build_frontend()
    log(f"Connecting to {CFG['host']}...")
    r = Remote()
    try:
        problems = preflight(r)
        if problems:
            log('Preflight problems:\n  - ' + '\n  - '.join(problems))
            sys.exit(1)
        if '--check' in args:
            log('Preflight OK (no changes made).')
            return
        rel = deploy(r)
        verify(r)
        log(f'Done. Release {rel} is live at https://{DOMAIN}')
    finally:
        r.c.close()


if __name__ == '__main__':
    main()
