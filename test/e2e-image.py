#!/usr/bin/env python3
"""E2E: an image read through `capability` must reach the model, not just its file attributes.

Creates a throwaway session, pins it to a majia that keeps `read_image` off the resident
surface (so the model has to go through `capability`), asks for the digits drawn in a
generated PNG, then asserts both the answer and the `image` block in the session log.
Everything it creates is removed afterwards.
"""
import glob, json, os, re, shutil, subprocess, urllib.request
from playwright.sync_api import sync_playwright

LOG_PATH_FILE = os.environ.get('DSH_WEB_LOG_PATH', '/tmp/dsh-web-mode.logpath')
BASE_URL = os.environ.get('DSH_WEB_URL', 'http://127.0.0.1:3081')
DSH_HOME = os.environ.get('DSH_HOME', os.path.expanduser('~/.dsh'))
PROBE = os.environ.get('MAJIA_IMAGE_PROBE', '/tmp/majia-cap-probe.png')
ANSWER = os.environ.get('MAJIA_IMAGE_ANSWER', '7391')
MODE = os.environ.get('MAJIA_IMAGE_MODE', 'omni-ptc')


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
            return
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

    url = f'{BASE_URL}/?token={read_token()}'
    before = set(api_get('/majia/api/state')['sessions'])
    created, sess_id = set(), None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={'width': 1280, 'height': 900})
            page.goto(url, wait_until='domcontentloaded', timeout=90000)
            page.locator('[contenteditable="true"]').first.wait_for(state='visible', timeout=60000)
            page.wait_for_timeout(1500)

            send_and_wait(page, '只回复 ok1，不要调用任何工具。', 'ok1')
            new = sorted(set(api_get('/majia/api/state')['sessions']) - before)
            assert new, 'Expected a new live session'
            sess_id = new[0]
            created.update(new)
            print('Created session:', sess_id)

            sw = api_post('/majia/api/switch', {'session': sess_id, 'mode': MODE})
            assert sw.get('ok'), f'switch failed: {sw}'
            eff = api_get(f'/majia/api/effective?session={sess_id}')
            resident = eff.get('tools') or []
            print('Effective:', eff.get('mode'), 'resident tools:', resident)
            assert 'read_image' not in resident, 'read_image must not be resident, or the test proves nothing'
            page.wait_for_timeout(500)

            send_and_wait(page, f'用 capability 调用 read_image 读取 {PROBE}，只回复图中显示的四位数字。', ANSWER)
            print('Model answered the digits drawn in the image:', ANSWER)

            page.wait_for_timeout(1500)
            created.update(set(api_get('/majia/api/state')['sessions']) - before)
            browser.close()

        files = glob.glob(f'{DSH_HOME}/sessions/**/{sess_id}/session.v4.jsonl.zstd', recursive=True)
        assert files, f'Log not found for {sess_id}'
        raw = subprocess.check_output(['zstd', '-dc', files[0]], text=True)
        calls, images, texts = [], 0, []
        for line in raw.splitlines():
            event = json.loads(line)
            data = event.get('data') or {}
            if event.get('type') == 'tool/call':
                name = data.get('name')
                if name:
                    calls.append(name)
            elif event.get('type') == 'tool/result':
                for block in ((data.get('message') or {}).get('content') or []):
                    if block.get('type') == 'image':
                        images += 1
                    elif block.get('type') == 'text':
                        texts.append(block.get('text'))
        print('Tool calls:', calls)
        print('Image blocks in tool results:', images)
        assert images >= 1, 'no image block reached the model: capability dropped the attachment'
        assert any('640x320' in (t or '') or 'majia-cap-probe' in (t or '') for t in texts), \
            f'the text summary was dropped alongside the image: {texts}'
        print('E2E-IMAGE PASS')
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
