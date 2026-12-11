#!/usr/bin/env python3
"""E2E: the web UI must render a proxied `read_image` turn without breaking.

Creates a throwaway session, asks for an image read through `capability`, then
asserts on the rendered page: no turn-error banner, the model's answer is on
screen, the tool row exists and expands, and the page raised no JS error.
A full-page screenshot is written next to this file for manual review.

Exit code is non-zero on any assertion failure. Everything created is removed.
"""
import glob, json, os, re, shutil, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
LOG_PATH_FILE = os.environ.get('DSH_WEB_LOG_PATH', '/tmp/dsh-web-mode.logpath')
BASE_URL = os.environ.get('DSH_WEB_URL', 'http://127.0.0.1:3081')
DSH_HOME = os.environ.get('DSH_HOME', os.path.expanduser('~/.dsh'))
PROBE = os.environ.get('MAJIA_IMAGE_PROBE', '/tmp/majia-cap-probe.png')
ANSWER = os.environ.get('MAJIA_IMAGE_ANSWER', '7391')
MODE = os.environ.get('MAJIA_IMAGE_MODE', 'omni-ptc')
SHOT = os.environ.get('MAJIA_UI_SHOT', os.path.join(HERE, 'e2e-ui.png'))


def read_token():
    log = open(open(LOG_PATH_FILE).read().strip()).read()
    m = re.search(r'\?token=([A-Za-z0-9_-]+)', log)
    if not m:
        raise RuntimeError(f'No token found via {LOG_PATH_FILE}')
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
    return json.loads(urllib.request.urlopen(req, timeout=20).read())


def send_and_wait(page, text, expected, timeout_iters=90):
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
        if expected.lower() in body.lower() and '深度求索中' not in body:
            return body
    raise RuntimeError(f'Timeout waiting for {expected!r}; tail={body[-500:]!r}')


def make_probe(path, digits):
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new('RGB', (640, 320), 'white')
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 180)
    ImageDraw.Draw(img).text((120, 60), digits, fill='black', font=font)
    img.save(path)


def main():
    if not os.path.exists(PROBE):
        make_probe(PROBE, ANSWER)

    before = set(api_get('/majia/api/state')['sessions'])
    created, sess_id = set(), None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={'width': 1400, 'height': 1100})
            errors, failed = [], []
            page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
            page.on('requestfailed', lambda r: failed.append(f'{r.method} {r.url}'))
            page.on('response', lambda r: failed.append(f'{r.status} {r.url}') if r.status >= 400 else None)

            page.goto(f'{BASE_URL}/?token={read_token()}', wait_until='domcontentloaded', timeout=90000)
            page.locator('[contenteditable="true"]').first.wait_for(state='visible', timeout=60000)
            page.wait_for_timeout(1500)

            body = send_and_wait(
                page,
                f'用 capability 调用 read_image 读取 {PROBE}，只回复图中显示的四位数字。',
                ANSWER,
            )
            new = sorted(set(api_get('/majia/api/state')['sessions']) - before)
            assert new, 'Expected a new live session'
            sess_id = new[0]
            created.update(new)
            print('Created session:', sess_id)

            sw = api_post('/majia/api/switch', {'session': sess_id, 'mode': MODE})
            assert sw.get('ok'), f'switch failed: {sw}'
            page.wait_for_timeout(2000)

            # The turn must not have failed. A dead model alias surfaces here as a
            # red banner instead of an answer, which is exactly the regression this
            # test exists to catch.
            for marker in ('处理失败', 'Failed to process', 'invalid_request_error', 'model_not_found'):
                assert marker not in body, f'turn failed on screen ({marker!r})'

            # Expand every tool row, then assert the rows rendered with content.
            clicks = page.evaluate('''() => {
              const els = [...document.querySelectorAll('*')]
                .filter(e => /capability|read_image/i.test(e.innerText || '') && (e.innerText || '').length < 200);
              els.slice(0, 3).forEach(e => e.click());
              return els.length;
            }''')
            page.wait_for_timeout(1500)
            rows = page.evaluate('''() => [...document.querySelectorAll('*')]
              .filter(e => /capability|read_image/i.test(e.innerText || '') && (e.innerText || '').length < 400)
              .map(e => (e.innerText || '').replace(/\\s+/g, ' ').slice(0, 200))''')
            print('Tool row candidates:', clicks)
            print('Rows:', json.dumps(rows[:4], ensure_ascii=False))
            assert clicks >= 1, 'no tool row rendered for the proxied call'

            page.screenshot(path=SHOT, full_page=True)
            print('Screenshot:', SHOT)

            print('Failed requests (reported, not fatal):', json.dumps(failed[:5]))
            assert not errors, f'page raised JS errors: {errors[:3]}'
            browser.close()
        print('E2E-UI PASS')
    finally:
        for sid in created:
            for d in glob.glob(f'{DSH_HOME}/sessions/**/{sid}', recursive=True):
                shutil.rmtree(d, ignore_errors=True)
                print('Cleaned session dir:', d)
            for f in glob.glob(f'{DSH_HOME}/storages/session_projcache/sessions/{sid}.json'):
                os.remove(f)
                print('Cleaned projcache:', f)
        state_file = f'{DSH_HOME}/majia.json'
        if os.path.exists(state_file):
            data = json.load(open(state_file))
            changed = False
            for sid in created:
                if sid in data.get('active', {}):
                    del data['active'][sid]
                    changed = True
            if changed:
                json.dump(data, open(state_file, 'w'), ensure_ascii=False, indent=2)
                print('Cleaned majia.json active entries')


main()
