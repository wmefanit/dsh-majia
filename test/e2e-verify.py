#!/usr/bin/env python3
"""E2E verification for dsh-majia against a live dsh web instance (creates & cleans up a new session)."""
import glob, json, os, re, shutil, subprocess, urllib.request
from playwright.sync_api import sync_playwright

LOG_PATH_FILE = os.environ.get('DSH_WEB_LOG_PATH', '/tmp/dsh-web-mode.logpath')
BASE_URL = os.environ.get('DSH_WEB_URL', 'http://127.0.0.1:3081')
DSH_HOME = os.environ.get('DSH_HOME', os.path.expanduser('~/.dsh'))
# Models the switch test may move to, in order. A dead upstream alias makes the
# following turn fail with a provider error, so this is configurable per install.
MODELS = [m.strip() for m in os.environ.get('MAJIA_E2E_MODELS', 'pi_7,pi_8').split(',') if m.strip()]


def read_token():
    log_path = open(LOG_PATH_FILE).read().strip()
    log = open(log_path).read()
    m = re.search(r'\?token=([A-Za-z0-9_-]+)', log)
    if not m:
        raise RuntimeError(f'No token found in {log_path}')
    return m.group(1)


def api_get(path):
    return json.loads(urllib.request.urlopen(f'{BASE_URL}{path}', timeout=45).read())


def api_post(path, payload):
    req = urllib.request.Request(
        f'{BASE_URL}{path}',
        data=json.dumps(payload).encode(),
        headers={'content-type': 'application/json'},
        method='POST',
    )
    return json.loads(urllib.request.urlopen(req, timeout=15).read())


def send_and_wait(page, text, expected_sub, timeout_iters=60):
    box = page.locator('[contenteditable="true"]').first
    box.wait_for(state='visible', timeout=60000)
    box.click()
    page.wait_for_timeout(300)
    page.keyboard.type(text, delay=15)
    page.wait_for_timeout(400)
    page.keyboard.press('Enter')
    body = ''
    for _ in range(timeout_iters):
        page.wait_for_timeout(2000)
        body = page.inner_text('body')
        if expected_sub.lower() in body.lower() and '深度求索中' not in body:
            return
    raise RuntimeError(f'Timeout waiting for {expected_sub!r}; tail={body[-400:]!r}')


def main():
    url = f'{BASE_URL}/?token={read_token()}'
    before = set(api_get('/majia/api/state')['sessions'])
    created = set()
    sess_id = None

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={'width': 1280, 'height': 900})
            page.goto(url, wait_until='domcontentloaded', timeout=90000)
            page.locator('[contenteditable="true"]').first.wait_for(state='visible', timeout=60000)
            page.wait_for_timeout(1500)

            send_and_wait(page, '只回复 ok1，不要调用任何工具。', 'ok1', timeout_iters=90)
            after = set(api_get('/majia/api/state')['sessions'])
            new_sids = sorted(after - before)
            assert new_sids, 'Expected a new live session'
            sess_id = new_sids[0]
            created.update(new_sids)
            print('Created session:', sess_id)

            # Switch model to a different pi_* model
            cur = page.evaluate('''() => {
              const b = [...document.querySelectorAll('button')].find(x => /^pi_\d+$/i.test(x.innerText.trim()));
              if (b) { b.click(); return b.innerText.trim(); }
              return null;
            }''')
            page.wait_for_timeout(500)
            page.evaluate('''() => {
              const el = [...document.querySelectorAll('[role="menuitem"], button')].find(x => x.innerText.includes('模型'));
              if (el) el.click();
            }''')
            page.wait_for_timeout(500)
            picked = page.evaluate('''([prev, wanted]) => {
              const items = [...document.querySelectorAll('[role="menuitem"], [role="option"], button')];
              const usable = (el) => {
                const t = el.innerText.trim();
                return !t.includes(prev) && !t.includes('模型');
              };
              const target = wanted.map(w => items.find(el => el.innerText.trim() === w && usable(el))).find(Boolean)
                || items.find(el => /pi_\d+/i.test(el.innerText) && usable(el));
              if (target) { target.click(); return target.innerText.trim().replace(/\s+/g, ' '); }
              return null;
            }''', [cur, MODELS])
            print('Switched model:', cur, '->', picked)
            page.wait_for_timeout(600)

            send_and_wait(page, '只回复 ok2，不要调用任何工具。', 'ok2', timeout_iters=90)

            # Switch session to readonly-review and spawn a subagent
            sw = api_post('/majia/api/switch', {'session': sess_id, 'mode': 'readonly-review'})
            assert sw.get('ok'), f'switch failed: {sw}'
            page.wait_for_timeout(500)

            send_and_wait(page, '用 capability 工具调用 subagent，启动一个子代理计算 12345 加 54321 等于多少并只回复结果数字。', '66666', timeout_iters=90)
            page.wait_for_timeout(1500)

            end_sessions = set(api_get('/majia/api/state')['sessions'])
            created.update(end_sessions - before)
            for sid in sorted(created):
                eff = api_get(f'/majia/api/effective?session={sid}')
                print('Effective:', sid, 'mode=', eff.get('mode'), 'tools=', eff.get('tools'))
                assert eff.get('mode') == 'readonly-review', f'Expected readonly-review for {sid}, got {eff.get("mode")}'
            browser.close()

        files = glob.glob(f'{DSH_HOME}/sessions/**/{sess_id}/session.v4.jsonl.zstd', recursive=True)
        assert files, f'Log not found for {sess_id}'
        raw = subprocess.check_output(['zstd', '-dc', files[0]], text=True)
        kinds, models = [], []
        user_turns = 0
        kinds_before_ro = []
        for line in raw.splitlines():
            e = json.loads(line)
            if e.get('type') == 'user/message':
                k = ((e.get('data') or {}).get('source') or {}).get('kind')
                kinds.append(k)
                if k == 'user':
                    user_turns += 1
                if user_turns < 3:
                    kinds_before_ro.append(k)
            elif e.get('type') == 'request/header':
                cfg = ((e.get('data') or {}).get('header') or {}).get('config') or {}
                models.append(cfg.get('model'))
        print('Header models:', models)
        print('User message kinds (before readonly-review):', kinds_before_ro)
        assert len(set(models)) >= 2, f'Expected model switch in headers: {models}'
        assert 'model-selection' not in kinds, f'model-selection leaked: {kinds}'
        assert 'skill-catalog' not in kinds_before_ro, f'skill-catalog leaked under omni-ptc: {kinds_before_ro}'
        assert 'subagent-settled' in kinds, f'Expected subagent-settled in {kinds}'
        # Find and verify/clean any recent child subagent session created by this parent
        recent = subprocess.check_output(['find', f'{DSH_HOME}/sessions', '-name', 'session.v4.jsonl.zstd', '-newermt', '-5 minutes'], text=True).splitlines()
        for f in recent:
            try:
                first_line = subprocess.check_output(['zstd', '-dc', f], text=True).splitlines()[0]
                hdr = (json.loads(first_line).get('data') or {})
                if hdr.get('parentSession') == sess_id:
                    created.add(hdr.get('id'))
                    print('Verified child subagent session:', hdr.get('id'), 'origin=', hdr.get('origin'))
            except Exception:
                pass
        print('E2E PASS')
    finally:
        for sid in created:
            for d in glob.glob(f'{DSH_HOME}/sessions/**/{sid}', recursive=True):
                shutil.rmtree(d, ignore_errors=True)
                print('Cleaned session dir:', d)
            for f in glob.glob(f'{DSH_HOME}/storages/session_projcache/sessions/{sid}.json'):
                os.remove(f)
                print('Cleaned projcache:', f)
        if created:
            p = f'{DSH_HOME}/majia.json'
            data = json.load(open(p))
            changed = False
            for sid in created:
                if sid in data.get('active', {}):
                    del data['active'][sid]
                    changed = True
            if changed:
                json.dump(data, open(p, 'w'), ensure_ascii=False, indent=2)
                print('Cleaned majia.json active entries')


if __name__ == '__main__':
    main()
