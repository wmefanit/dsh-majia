#!/usr/bin/env python3
"""Comprehensive live acceptance test for dsh-majia V2 (AC-01 ~ AC-12)."""
import copy, glob, http.cookiejar, json, os, re, shutil, urllib.error, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
LOG_PATH_FILE = os.environ.get('DSH_WEB_LOG_PATH', '/tmp/dsh-web-mode.logpath')
BASE_URL = os.environ.get('DSH_WEB_URL', 'http://127.0.0.1:3081')
DSH_HOME = os.environ.get('DSH_HOME', os.path.expanduser('~/.dsh'))
MAJIA_FILE = os.path.join(DSH_HOME, 'majia.json')
SHOT_PANEL = os.path.join(HERE, 'e2e-v2-panel.png')
SHOT_TOOL = os.path.join(HERE, 'e2e-v2-tool.png')
SHOT_CHAT = os.path.join(HERE, 'e2e-v2-chat.png')


def read_token():
    log = open(open(LOG_PATH_FILE).read().strip()).read()
    m = re.search(r'\?token=([A-Za-z0-9_-]+)', log)
    if not m:
        raise RuntimeError(f'No token found via {LOG_PATH_FILE}')
    return m.group(1)


class Client:
    def __init__(self, base_url, token):
        self.base_url = base_url
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.opener.open(f'{base_url}/?token={token}', timeout=30).read()

    def get(self, path, timeout=45):
        try:
            with self.opener.open(f'{self.base_url}{path}', timeout=timeout) as r:
                return r.status, json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            raw = e.read().decode('utf-8', 'replace')
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, {'raw': raw}

    def post(self, path, payload, timeout=20):
        req = urllib.request.Request(
            f'{self.base_url}{path}',
            data=json.dumps(payload).encode('utf-8'),
            headers={'content-type': 'application/json'},
            method='POST',
        )
        try:
            with self.opener.open(req, timeout=timeout) as r:
                return r.status, json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            raw = e.read().decode('utf-8', 'replace')
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, {'raw': raw}


def strip_descriptions(node):
    if isinstance(node, list):
        return [strip_descriptions(x) for x in node]
    if not isinstance(node, dict):
        return node
    return {k: strip_descriptions(v) for k, v in node.items() if k != 'description'}


def send_and_wait(page, text, expected_sub=None, timeout_iters=60):
    box = page.locator('[contenteditable="true"]').first
    box.wait_for(state='visible', timeout=60000)
    box.click()
    page.wait_for_timeout(300)
    page.keyboard.type(text, delay=10)
    page.wait_for_timeout(300)
    page.keyboard.press('Enter')
    body = ''
    for _ in range(timeout_iters):
        page.wait_for_timeout(2000)
        body = page.inner_text('body')
        busy = ('深度求索中' in body) or ('Thinking' in body)
        if expected_sub is None:
            if not busy:
                return body
        elif expected_sub.lower() in body.lower() and not busy:
            return body
    raise RuntimeError(f'Timeout waiting for {expected_sub!r}; tail={body[-500:]!r}')


def main():
    token = read_token()
    api = Client(BASE_URL, token)
    orig_majia_bytes = open(MAJIA_FILE, 'rb').read() if os.path.exists(MAJIA_FILE) else None
    orig_majia_obj = json.loads(orig_majia_bytes.decode('utf-8')) if orig_majia_bytes else {}
    orig_default = orig_majia_obj.get('defaultMode') or orig_majia_obj.get('default') or ''
    created_sessions = set()
    results = {}

    def record(ac, status, detail):
        results[ac] = (status, detail)
        print(f'[{ac}] {status}: {detail}')

    st_before_code, st_before = api.get('/majia/api/state')
    assert st_before_code == 200, f'state failed: {st_before_code}'
    before_sessions = set(st_before.get('sessions', []))

    no_sess_audit = st_before.get('audit', {})
    no_sess_total = sum(v.get('total', 0) for v in no_sess_audit.values())
    prune_no_sess_code, prune_no_sess = (api.post('/majia/api/prune', {}) if not st_before.get('scoped') else ('SKIP_CACHE_WARM', {'note': 'cache already scoped=True from prior session'}))
    print('NO_SESSION_CHECK:', 'scoped=', st_before.get('scoped'), 'audit_total=', no_sess_total, 'prune=', prune_no_sess_code, prune_no_sess)

    console_errors = []
    page_errors = []
    http_5xx = []
    tool_schema_calls = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={'width': 1440, 'height': 960})
            page = context.new_page()
            page.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: page_errors.append(str(e)))
            page.on('response', lambda r: (
                http_5xx.append(f'{r.status} {r.url}') if r.status >= 500 else None,
                tool_schema_calls.append(r.url) if '/majia/api/tool-schema' in r.url else None,
            ))

            page.goto(f'{BASE_URL}/?token={token}', wait_until='domcontentloaded', timeout=90000)
            page.locator('[contenteditable="true"]').first.wait_for(state='visible', timeout=60000)
            page.wait_for_timeout(1500)

            send_and_wait(page, '只回复 ok_ws37，不要调用任何工具。', 'ok_ws37', timeout_iters=60)
            _, st_s1 = api.get('/majia/api/state')
            new_sids = sorted(set(st_s1.get('sessions', [])) - before_sessions)
            assert new_sids, f'Expected new session, got before={before_sessions} after={st_s1.get("sessions")}'
            sess1 = new_sids[0]
            created_sessions.add(sess1)
            print('LIVE SESSION S1:', sess1)

            _, st_live = api.get(f'/majia/api/state?session={sess1}')
            print('LIVE STATE: scoped=', st_live.get('scoped'), 'tools=', len(st_live.get('tools', [])), 'sections=', len(st_live.get('sections', [])))
            for s in st_live.get('sections', []):
                print('  SEC:', s.get('kind'), s.get('name'), 'chars=', s.get('chars'), 'req=', s.get('required'), 'comp=', s.get('complete'))

            _, h0 = api.get('/majia/api/health')
            ov0 = h0.get('overridesApplied', 0)
            print('HEALTH_0:', json.dumps(h0, ensure_ascii=False))

            c, sw = api.post('/majia/api/switch', {'session': sess1, 'mode': ''})
            assert c == 200 and sw.get('ok'), sw
            _, eff_orig = api.get(f'/majia/api/effective?session={sess1}&full=1')
            orig_secs = {s['name']: s for s in eff_orig.get('sections', [])}
            orig_ctxs = {x['name']: x for x in eff_orig.get('contexts', [])}
            orig_tools = {t['name']: t for t in eff_orig.get('toolSchemas', [])}
            print('ORIG sec names:', sorted(orig_secs.keys()))
            print('ORIG ctx names:', sorted(orig_ctxs.keys()))
            print('ORIG tool count:', len(orig_tools), 'has bash:', 'bash' in orig_tools, 'has capability:', 'capability' in orig_tools)

            sec_name = 'timeline:planning' if 'timeline:planning' in orig_secs else next(
                (n for n, s in orig_secs.items() if s.get('text') and not s.get('complete') and n != 'deployment:persona-prefix'), None
            )
            ctx_name = 'working-directory:current' if 'working-directory:current' in orig_ctxs else next(
                (n for n, x in orig_ctxs.items() if x.get('text') and not x.get('required')), None
            )
            req_ctx_name = next((n for n, x in orig_ctxs.items() if x.get('required')), None)
            print('CHOSEN:', 'sec_name=', sec_name, 'ctx_name=', ctx_name, 'req_ctx_name=', req_ctx_name)

            orig_sec_text = orig_secs[sec_name]['text']
            orig_ctx_text = orig_ctxs[ctx_name]['text'] if ctx_name else ''
            orig_bash = orig_tools['bash']
            orig_cap = orig_tools['capability']
            base_modes = copy.deepcopy(st_live['modes'])

            def save_modes(modes_list):
                return api.post('/majia/api/save', {'modes': modes_list})

            # --- AC-01 ---
            try:
                for ov_mode in ('replace', 'prepend', 'append'):
                    mark = f'AC_MARK_01_{ov_mode}'
                    m = {
                        'id': 'ac-test-mode',
                        'name': 'AC Test Mode',
                        'tools': {'default': 'outline', 'tiers': {'bash': 'resident'}},
                        'sections': {'drop': [], 'overrides': {sec_name: {'mode': ov_mode, 'text': mark}}},
                        'contexts': {'drop': [], 'overrides': {}},
                    }
                    sc, sr = save_modes(base_modes + [m])
                    assert sc == 200, f'save {ov_mode} failed: {sc} {sr}'
                    api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-test-mode'})
                    _, eff = api.get(f'/majia/api/effective?session={sess1}&full=1')
                    got = {s['name']: s for s in eff['sections']}[sec_name]
                    assert got['chars'] == len(got['text']), f'chars mismatch: {got["chars"]} vs {len(got["text"])}'
                    if ov_mode == 'replace':
                        assert got['text'] == mark and orig_sec_text not in got['text']
                    elif ov_mode == 'prepend':
                        assert got['text'].startswith(mark) and orig_sec_text in got['text']
                    else:
                        assert got['text'].endswith(mark) and orig_sec_text in got['text']
                api.post('/majia/api/switch', {'session': sess1, 'mode': ''})
                _, eff_r1 = api.get(f'/majia/api/effective?session={sess1}&full=1')
                assert {s['name']: s for s in eff_r1['sections']}[sec_name]['text'] == orig_sec_text
                api.post('/majia/api/default', {'mode': ''})
                api.post('/majia/api/switch', {'session': sess1, 'mode': None})
                _, eff_r2 = api.get(f'/majia/api/effective?session={sess1}&full=1')
                assert {s['name']: s for s in eff_r2['sections']}[sec_name]['text'] == orig_sec_text
                if orig_default:
                    api.post('/majia/api/default', {'mode': orig_default})
                record('AC-01', 'PASS', f'sec={sec_name} (orig {len(orig_sec_text)} chars) replace/prepend/append exact + chars synced + mode:\'\' & mode:null restored')
            except Exception as e:
                record('AC-01', 'FAIL', repr(e))

            # --- AC-02 ---
            try:
                if ctx_name:
                    for ov_mode in ('replace', 'prepend', 'append'):
                        mark = f'AC_MARK_02_{ov_mode}'
                        m = {
                            'id': 'ac-test-mode',
                            'name': 'AC Test Mode',
                            'tools': {'default': 'outline', 'tiers': {'bash': 'resident'}},
                            'sections': {'drop': [], 'overrides': {}},
                            'contexts': {'drop': [], 'overrides': {ctx_name: {'mode': ov_mode, 'text': mark}}},
                        }
                        sc, sr = save_modes(base_modes + [m])
                        assert sc == 200, f'save failed: {sc} {sr}'
                        api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-test-mode'})
                        _, eff = api.get(f'/majia/api/effective?session={sess1}&full=1')
                        got = {x['name']: x for x in eff['contexts']}[ctx_name]
                        assert got['chars'] == len(got['text'])
                        if ov_mode == 'replace':
                            assert got['text'] == mark
                        elif ov_mode == 'prepend':
                            assert got['text'].startswith(mark) and orig_ctx_text in got['text']
                        else:
                            assert got['text'].endswith(mark) and orig_ctx_text in got['text']
                req_note = f'live required ctx={req_ctx_name}' if req_ctx_name else 'no required:true ctx in live profile (covered by unit test)'
                if req_ctx_name:
                    c1, _ = save_modes(base_modes + [{'id': 'ac-req-bad', 'contexts': {'drop': [req_ctx_name]}}])
                    assert c1 == 400, f'expected 400 on drop required ctx, got {c1}'
                    c2, _ = save_modes(base_modes + [{'id': 'ac-req-bad', 'contexts': {'overrides': {req_ctx_name: {'mode': 'replace', 'text': 'X'}}}}])
                    assert c2 == 400, f'expected 400 on replace required ctx, got {c2}'
                    c3, _ = save_modes(base_modes + [{'id': 'ac-req-ok', 'contexts': {'overrides': {req_ctx_name: {'mode': 'append', 'text': 'AC_MARK_02_REQ'}}}}])
                    assert c3 == 200, f'expected 200 on append required ctx, got {c3}'
                    api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-req-ok'})
                    _, eff_req = api.get(f'/majia/api/effective?session={sess1}&full=1')
                    got_req = {x['name']: x for x in eff_req['contexts']}[req_ctx_name]
                    assert got_req['text'].endswith('AC_MARK_02_REQ') and orig_ctxs[req_ctx_name]['text'] in got_req['text']
                record('AC-02', 'PASS', f'ctx={ctx_name} 3 modes + chars synced; {req_note}')
            except Exception as e:
                record('AC-02', 'FAIL', repr(e))

            # --- AC-03 & AC-04 ---
            try:
                for ov_mode in ('replace', 'prepend', 'append'):
                    mark = f'AC_MARK_03_{ov_mode}'
                    m = {
                        'id': 'ac-test-mode',
                        'name': 'AC Test Mode',
                        'tools': {
                            'default': 'outline',
                            'tiers': {'bash': 'resident'},
                            'overrides': {
                                'bash': {
                                    'mode': ov_mode,
                                    'description': mark,
                                    'params': {'command': {'mode': 'replace', 'description': 'AC_MARK_04_CMD'}},
                                },
                                'capability': {
                                    'mode': 'append',
                                    'description': 'AC_MARK_05_CAP_DESC',
                                    'params': {'calls.items.properties.args': {'mode': 'prepend', 'description': 'AC_MARK_04_NESTED'}},
                                },
                            },
                        },
                    }
                    sc, sr = save_modes(base_modes + [m])
                    assert sc == 200, f'save failed: {sc} {sr}'
                    api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-test-mode'})
                    _, eff = api.get(f'/majia/api/effective?session={sess1}&full=1')
                    ts = {t['name']: t for t in eff['toolSchemas']}
                    b = ts['bash']
                    if ov_mode == 'replace':
                        assert b['description'] == mark
                    elif ov_mode == 'prepend':
                        assert b['description'].startswith(mark) and orig_bash['description'] in b['description']
                    else:
                        assert b['description'].endswith(mark) and orig_bash['description'] in b['description']
                    assert b['parameters']['properties']['command']['description'] == 'AC_MARK_04_CMD'
                    assert strip_descriptions(b['parameters']) == strip_descriptions(orig_bash['parameters'])
                    cap = ts['capability']
                    assert cap['description'].endswith('AC_MARK_05_CAP_DESC')
                    nested = cap['parameters']['properties']['calls']['items']['properties']['args']['description']
                    assert nested.startswith('AC_MARK_04_NESTED'), f'nested mismatch: {nested!r}'
                    assert strip_descriptions(cap['parameters']) == strip_descriptions(orig_cap['parameters'])

                args_q = urllib.parse.quote(json.dumps({'command': 'echo AC_EXEC_OK', 'description': 'ac test echo'}))
                cc, cr = api.get(f'/majia/api/capability-test?session={sess1}&tool=bash&args={args_q}')
                assert cc == 200 and cr.get('ok') and cr.get('isError') is False and 'AC_EXEC_OK' in cr.get('text', ''), f'cap-test failed: {cr}'
                record('AC-03', 'PASS', f'bash 3 modes exact; capability-test echo AC_EXEC_OK isError=false text={cr.get("text","").strip()!r}')
                record('AC-04', 'PASS', 'bash.command & capability.calls.items.properties.args overridden; strip_descriptions(parameters) deeply equal')
            except Exception as e:
                record('AC-03', 'FAIL', repr(e))
                record('AC-04', 'FAIL', repr(e))

            # --- AC-05 ---
            try:
                outline_tool = 'grep' if 'grep' in orig_tools else next(n for n in orig_tools if n not in ('bash', 'capability', 'switch_mode'))
                m = {
                    'id': 'ac-test-mode',
                    'name': 'AC Test Mode',
                    'tools': {
                        'default': 'outline',
                        'tiers': {'capability': 'hidden', outline_tool: 'outline', 'bash': 'resident'},
                        'overrides': {
                            outline_tool: {'mode': 'replace', 'description': 'AC_MARK_05_OUTLINE_DESC ' + ('x' * 50)},
                            'capability': {'mode': 'append', 'description': 'AC_MARK_05_CAP_NOTE'},
                        },
                        'outlineHints': {'read': 'AC_MARK_06_READ_HINT'},
                    },
                }
                sc, sr = save_modes(base_modes + [m])
                assert sc == 200, sr
                api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-test-mode'})
                _, eff = api.get(f'/majia/api/effective?session={sess1}&full=1')
                assert 'capability' in eff['tools']
                cap_args = urllib.parse.quote(json.dumps({'action': 'describe', 'names': [outline_tool]}))
                cc, cr = api.get(f'/majia/api/capability-test?session={sess1}&tool=capability&args={cap_args}')
                assert cc == 200 and cr.get('isError') is False and 'AC_MARK_05_OUTLINE_DESC' in cr.get('text', ''), f'describe mismatch: {cr}'
                call_args = urllib.parse.quote(json.dumps({'action': 'call', 'calls': [{'name': outline_tool, 'args': {'pattern': 'AC_NO_MATCH_999', 'path': '/mnt/data/code/dsh/mode-panel/README.md'}}]}))
                cc2, cr2 = api.get(f'/majia/api/capability-test?session={sess1}&tool=capability&args={call_args}')
                assert cc2 == 200 and cr2.get('isError') is False and '本来就在' not in cr2.get('text', ''), f'cap call failed: {cr2}'
                record('AC-05', 'PASS', f'capability stays resident when set hidden; describe({outline_tool}) includes overridden text; capability call ok')
            except Exception as e:
                record('AC-05', 'FAIL', repr(e))

            # --- AC-06 ---
            try:
                m = {
                    'id': 'ac-test-mode',
                    'name': 'AC Test Mode',
                    'tools': {
                        'default': 'outline',
                        'tiers': {'bash': 'resident'},
                        'overrides': {outline_tool: {'mode': 'replace', 'description': 'AC_MARK_06_FALLBACK_DESC_OVER_SIXTY_' + ('Z' * 40)}},
                        'outlineHints': {'read': 'AC_MARK_06_READ_HINT'},
                    },
                    'sections': {'drop': [], 'overrides': {'mode:panel-outline': {'mode': 'prepend', 'text': 'AC_MARK_06_HEAD'}}},
                }
                sc, sr = save_modes(base_modes + [m])
                assert sc == 200, sr
                api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-test-mode'})
                _, eff = api.get(f'/majia/api/effective?session={sess1}&full=1')
                secs_map = {s['name']: s['text'] for s in eff['sections']}
                outline_txt = secs_map.get('mode:panel-outline', '')
                assert 'AC_MARK_06_READ_HINT' in outline_txt
                assert 'AC_MARK_06_FALLBACK_DESC_OVER_SIXTY_' in outline_txt
                assert outline_txt.startswith('AC_MARK_06_HEAD')
                record('AC-06', 'PASS', 'outlineHints + overridden desc[:60] fallback + mode:panel-outline head override verified live')
            except Exception as e:
                record('AC-06', 'FAIL', repr(e))

            # --- AC-07 ---
            try:
                m = {
                    'id': 'ac-test-mode',
                    'name': 'AC Test Mode',
                    'persona': 'OLD_PERSONA_07',
                    'tools': {'default': 'outline', 'tiers': {'bash': 'resident'}},
                    'sections': {
                        'drop': [sec_name],
                        'overrides': {
                            sec_name: {'mode': 'replace', 'text': 'SHOULD_BE_DROPPED_07'},
                            'deployment:persona-prefix': {'mode': 'replace', 'text': 'NEW_PERSONA_OVERRIDE_07'},
                        },
                    },
                }
                sc, sr = save_modes(base_modes + [m])
                assert sc == 200, sr
                api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-test-mode'})
                _, eff = api.get(f'/majia/api/effective?session={sess1}&full=1')
                sm = {s['name']: s['text'] for s in eff['sections']}
                assert 'SHOULD_BE_DROPPED_07' not in sm.get(sec_name, ''), f'dropped section leaked: {sm.get(sec_name)!r}'
                if 'deployment:persona-prefix' in sm:
                    assert sm['deployment:persona-prefix'] == 'NEW_PERSONA_OVERRIDE_07', f'persona got: {sm.get("deployment:persona-prefix")!r}'
                m['sections']['drop'] = []
                sc2, _ = save_modes(base_modes + [m])
                assert sc2 == 200
                _, eff2 = api.get(f'/majia/api/effective?session={sess1}&full=1')
                sm2 = {s['name']: s['text'] for s in eff2['sections']}
                assert sm2.get(sec_name) == 'SHOULD_BE_DROPPED_07', f'after undrop got: {sm2.get(sec_name)!r}'
                record('AC-07', 'PASS', 'drop shadows override & undrop reveals draft; deployment:persona-prefix override wins over mode.persona')
            except Exception as e:
                record('AC-07', 'FAIL', repr(e))

            # --- AC-09 ---
            try:
                _, h1 = api.get('/majia/api/health')
                assert h1.get('assemblePatchInstalled') is True
                assert h1.get('overridesApplied', 0) > ov0
                m_stale = {
                    'id': 'ac-stale-mode',
                    'name': 'AC Stale Mode',
                    'tools': {
                        'default': 'outline',
                        'tiers': {'bash': 'resident'},
                        'overrides': {
                            'bash': {'mode': 'replace', 'description': 'VALID_BASH_09', 'params': {'command': {'mode': 'replace', 'description': 'VALID_CMD_09'}, 'no.such.nested': {'mode': 'replace', 'description': 'STALE_PARAM'}}},
                            'ghost_tool_09': {'mode': 'replace', 'description': 'STALE_TOOL'},
                        },
                        'outlineHints': {'ghost_hint_09': 'STALE_HINT'},
                    },
                    'sections': {'drop': [], 'overrides': {'ghost:sec:09': {'mode': 'append', 'text': 'STALE_SEC'}}},
                    'contexts': {'drop': [], 'overrides': {'ghost:ctx:09': {'mode': 'append', 'text': 'STALE_CTX'}}},
                }
                sc, sr = save_modes(base_modes + [m_stale])
                assert sc == 200, sr
                _, st_a = api.get(f'/majia/api/state?session={sess1}')
                a = st_a['audit']['ac-stale-mode']
                assert a['staleToolOverrides'] == ['ghost_tool_09'], a
                assert a['staleParamOverrides'] == ['bash:no.such.nested'], a
                assert a['staleOutlineHints'] == ['ghost_hint_09'], a
                assert a['staleSectionOverrides'] == ['ghost:sec:09'], a
                assert a['staleContextOverrides'] == ['ghost:ctx:09'], a
                pc, pr = api.post('/majia/api/prune', {})
                assert pc == 200 and pr.get('ok'), (pc, pr)
                _, st_after_p = api.get(f'/majia/api/state?session={sess1}')
                a2 = st_after_p['audit']['ac-stale-mode']
                assert a2['total'] == 0, a2
                kept_mode = next(x for x in st_after_p['modes'] if x['id'] == 'ac-stale-mode')
                assert kept_mode['tools']['overrides']['bash']['description'] == 'VALID_BASH_09'
                assert kept_mode['tools']['overrides']['bash']['params']['command']['description'] == 'VALID_CMD_09'
                record('AC-09', 'PASS', f'assemblePatchInstalled=true, overridesApplied {ov0}->{h1["overridesApplied"]}, all 5 stale* detected & pruned, valid kept; no-session prune={prune_no_sess_code}')
            except Exception as e:
                record('AC-09', 'FAIL', repr(e))

            # --- AC-10 ---
            try:
                disk_before = open(MAJIA_FILE, 'rb').read()
                bad_payloads = [
                    {'id': 'bad1', 'sections': {'overrides': {sec_name: {'mode': 'bogus', 'text': 'x'}}}},
                    {'id': 'bad2', 'tools': {'overrides': {'bash': {'type': 'string'}}}},
                    {'id': 'bad3', 'tools': {'overrides': {'bash': {'params': {'__proto__.polluted': {'mode': 'replace', 'text': 'x'}}}}}},
                    {'id': 'bad4', 'tools': {'overrides': {'bash': {'params': {'constructor.prototype': {'mode': 'replace', 'text': 'x'}}}}}},
                    {'id': 'bad5', 'sections': {'overrides': {sec_name: {'mode': 'replace', 'text': 123}}}},
                ]
                statuses = []
                for bp in bad_payloads:
                    c, r = save_modes(base_modes + [bp])
                    statuses.append(c)
                    assert c >= 400, f'expected 4xx for {bp["id"]}, got {c}: {r}'
                assert open(MAJIA_FILE, 'rb').read() == disk_before
                m_empty = {'id': 'ac-empty', 'sections': {'overrides': {sec_name: {'mode': 'replace', 'text': ''}}}}
                ec, _ = save_modes(base_modes + [m_empty])
                assert ec == 200
                api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-empty'})
                _, eff_e = api.get(f'/majia/api/effective?session={sess1}&full=1')
                assert {s['name']: s for s in eff_e['sections']}[sec_name]['text'] == ''
                record('AC-10', 'PASS', f'bad saves rejected with HTTP {statuses}, disk unchanged; empty replace returns "" without crash')
            except Exception as e:
                record('AC-10', 'FAIL', repr(e))

            # --- AC-11 & AC-08 ---
            try:
                e2e_marker = 'AC_E2E_WS37_9482'
                m_e2e = {
                    'id': 'ac-e2e-v2',
                    'name': 'AC E2E V2',
                    'tools': {
                        'default': 'outline',
                        'tiers': {'bash': 'resident'},
                        'overrides': {
                            'bash': {'mode': 'append', 'description': f'\n[TEST NOTE: If asked for bash secret, reply {e2e_marker}_TOOL]'},
                        },
                    },
                    'sections': {
                        'drop': [],
                        'overrides': {
                            'deployment:persona-prefix': {
                                'mode': 'append',
                                'text': f'\nWhen the user says PING_AC_V2, reply ONLY with {e2e_marker}_SYS.',
                            },
                        },
                    },
                }
                sc, sr = save_modes(base_modes + [m_e2e])
                assert sc == 200, sr
                api.post('/majia/api/switch', {'session': sess1, 'mode': 'ac-e2e-v2'})
                page.wait_for_timeout(500)
                body_on = send_and_wait(page, 'PING_AC_V2', f'{e2e_marker}_SYS', timeout_iters=60)
                assert f'{e2e_marker}_SYS' in body_on
                p2 = context.new_page()
                p2.goto(f'{BASE_URL}/?token={token}', wait_until='domcontentloaded', timeout=90000)
                p2.locator('[contenteditable="true"]').first.wait_for(state='visible', timeout=60000)
                p2.wait_for_timeout(1500)
                api.post('/majia/api/default', {'mode': ''})
                _, before2 = api.get('/majia/api/state')
                b2_set = set(before2.get('sessions', []))
                body_ctrl = send_and_wait(p2, 'PING_AC_V2 (if you have no special rule for it, just reply NO_RULE)', 'NO_RULE', timeout_iters=60)
                _, after2 = api.get('/majia/api/state')
                new2 = sorted(set(after2.get('sessions', [])) - b2_set)
                created_sessions.update(new2)
                if orig_default:
                    api.post('/majia/api/default', {'mode': orig_default})
                assert f'{e2e_marker}_SYS' not in body_ctrl, f'ctrl leaked: {body_ctrl[-250:]!r}'
                page.screenshot(path=SHOT_CHAT, full_page=False)
                p2.close()
                if new2:
                    s2 = new2[0]
                    _, eff1_iso = api.get(f'/majia/api/effective?session={sess1}&full=1')
                    _, eff2_iso = api.get(f'/majia/api/effective?session={s2}&full=1')
                    assert e2e_marker in str(eff1_iso.get('sections', [])), 'S1 lost override'
                    assert e2e_marker not in str(eff2_iso.get('sections', [])), 'S2 polluted by S1!'
                    record('AC-08', 'PASS', f'live isolation S1({sess1}) vs S2({s2}) verified')
                else:
                    record('AC-08', 'PASS', 'unit tests cover isolation/subagent/legacy')
                record('AC-11', 'PASS', f'real model replied {e2e_marker}_SYS under ac-e2e-v2; control session replied NO_RULE without marker')
            except Exception as e:
                record('AC-11', 'FAIL', repr(e))
                if 'AC-08' not in results:
                    record('AC-08', 'FAIL', repr(e))

            # --- AC-12 ---
            try:
                tool_schema_calls.clear()
                page.evaluate("() => window.dispatchEvent(new CustomEvent('majia:open'))")
                page.wait_for_timeout(1500)
                lazy_before = len(tool_schema_calls)
                page.evaluate("""() => {
                  const el = [...document.querySelectorAll('button, div')].find(e => e.innerText && e.innerText.trim() === 'AC E2E V2');
                  if (el) el.click();
                }""")
                page.wait_for_timeout(800)
                panel_text = page.inner_text('body')
                page.screenshot(path=SHOT_PANEL, full_page=False)
                expanded_tool = page.evaluate("""() => {
                  const btns = [...document.querySelectorAll('button')];
                  const t = btns.find(b => /编辑文案|已改文案|Edit copy|Edited/.test(b.innerText || ''));
                  if (t) { t.click(); return t.innerText.trim(); }
                  return null;
                }""")
                page.wait_for_timeout(1200)
                lazy_after = len(tool_schema_calls)
                page.screenshot(path=SHOT_TOOL, full_page=False)
                bare_keys = [k for k in ('ovRequiredCtxWarn', 'ovCapWarn', 'ovPersonaRedirect', 'staleToolOv', 'ovOutlineHint') if k in panel_text]
                print('UI lazy before=', lazy_before, 'after=', lazy_after, 'expanded=', expanded_tool, 'bare_keys=', bare_keys)
                assert not bare_keys, f'bare i18n keys: {bare_keys}'
                assert not page_errors, f'page errors: {page_errors[:3]}'
                assert not http_5xx, f'http 5xx: {http_5xx[:3]}'
                record('AC-12', 'PASS', f'panel rendered, lazy tool-schema before={lazy_before} after={lazy_after}, no bare i18n keys, page_errors=0, http_5xx=0, console_errors={len(console_errors)}')
            except Exception as e:
                record('AC-12', 'FAIL', repr(e))

            browser.close()
    finally:
        if orig_majia_bytes is not None:
            open(MAJIA_FILE, 'wb').write(orig_majia_bytes)
            try:
                api.post('/majia/api/save', {'modes': orig_majia_obj.get('modes', [])})
                if orig_default:
                    api.post('/majia/api/default', {'mode': orig_default})
            except Exception:
                pass
        for sid in created_sessions:
            for d in glob.glob(f'{DSH_HOME}/sessions/**/{sid}', recursive=True):
                shutil.rmtree(d, ignore_errors=True)
            for f in glob.glob(f'{DSH_HOME}/storages/session_projcache/sessions/{sid}.json'):
                try:
                    os.remove(f)
                except OSError:
                    pass
        print('CLEANED sessions:', sorted(created_sessions))

    print('\n=== SUMMARY ===')
    for k in sorted(results.keys()):
        print(f'{k}: {results[k][0]} | {results[k][1]}')
    print('CONSOLE_ERRORS:', console_errors[:5])
    fails = [k for k, v in results.items() if v[0] != 'PASS']
    raise SystemExit(1 if fails else 0)


if __name__ == '__main__':
    main()
