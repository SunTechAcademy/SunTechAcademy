"""Smoke-test the built shared image without network access or production secrets.
Run from the repository root: python3 src/attendbot/test/shared-image.py
"""
import subprocess
import time
import uuid

name = 'attendbot-shared-test-' + uuid.uuid4().hex[:8]
image = 'suntechacademy-attendbot:local'

def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT).strip()

def inside(*args):
    return run('docker', 'exec', name, *args)

def healthy():
    return inside('curl', '-s', '-o', '/dev/null', '-w', '%{http_code}', 'http://127.0.0.1:8080/up') == '200'

try:
    run('docker', 'run', '-d', '--name', name, '--network', 'none', '--memory', '256m', '--cpus', '1',
        '-e', 'APP_ENV=testing', '-e', 'APP_KEY=base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        '-e', 'APP_DEBUG=false', '-e', 'CACHE_STORE=array', '-e', 'SESSION_DRIVER=array',
        '-e', 'ATTENDBOT_ENABLED=false', image)
    for _ in range(90):
        try:
            status = inside('supervisorctl', 'status')
            if all(any(line.startswith(p + ' ') and 'RUNNING' in line for line in status.splitlines())
                   for p in ['php', 'nginx', 'attendbot']) and healthy():
                break
        except subprocess.CalledProcessError:
            pass
        time.sleep(1)
    else:
        raise AssertionError('Shared PHP/Nginx/AttendBot startup did not become healthy')
    inside('sh', '-c', 'test ! -e /var/www/html/.env && test ! -e /var/www/html/attendbot/.env')
    old = inside('supervisorctl', 'pid', 'attendbot')
    assert int(old) > 0
    inside('sh', '-c', f'kill -9 {int(old)}')
    for _ in range(30):
        current = inside('supervisorctl', 'pid', 'attendbot')
        if current != old and int(current) > 0:
            break
        time.sleep(1)
    else:
        raise AssertionError('Supervisor did not restart AttendBot')
    assert healthy(), 'Web health must remain good after Bot restart'
    print('PASS: PHP, Nginx and AttendBot coexist in 256MB; Web /up returns 200.')
    print('PASS: Supervisor restarts killed Bot; Web remains healthy.')
    print('PASS: No .env in image; network disabled throughout.')
    print('Idle container memory:', run('docker', 'stats', '--no-stream', '--format', '{{.MemUsage}}', name))
finally:
    subprocess.run(['docker', 'rm', '-f', name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
