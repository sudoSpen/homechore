"""Browser walkthrough of signing in, invites and separate households. Run like walk.py:  python3 test/accounts.py [output folder]"""
import json, os, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots-accounts'; os.makedirs(OUT, exist_ok=True)
data = tempfile.mkdtemp(); PORT = '8098'; U = 'http://localhost:' + PORT; errs = []; PW = 'three brown foxes'
env = {**os.environ, 'DATA_DIR': data, 'PORT': PORT, 'TZ': 'America/Denver', 'STARTER_RECIPES': '0'}
def start(f): p = subprocess.Popen(['node', 'src/' + f], cwd=ROOT, env=env, stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL); time.sleep(2.5); return p
def post(p, b): return json.load(urllib.request.urlopen(urllib.request.Request(U + '/api' + p, json.dumps(b).encode(), {'x-homechore': '1'})))
srv = start('server.js'); post('/setup', {'names': ['Sam', 'Riley']}); post('/items', {'text': 'secret sauce'}); srv.terminate(); srv.wait(); srv = start('main.js')  # a home from 1.x, updated
try:
    with sync_playwright() as p:
        br = p.chromium.launch()
        def page(w=390, h=844, **k):
            c = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1.5, **k); g = c.new_page(); g.set_default_timeout(7000); g.on('pageerror', lambda e: errs.append(str(e))); return g
        def shot(g, n):
            g.wait_for_timeout(400); g.screenshot(path=f'{OUT}/{n}.png'); assert g.evaluate('document.documentElement.scrollWidth <= innerWidth'), n + ' scrolls sideways'
        def link(g): v = g.input_value('#invite-link'); g.click('#sheet [data-act=close]'); return v
        settings = lambda g: (g.evaluate("location.hash='today'"), g.click('[data-act=settings]'), g.wait_for_selector('#sheet :text("Appearance")'))
        g = page(); g.goto(U); g.wait_for_selector('#code-form'); shot(g, '01-code'); g.fill('[name=code]', 'WRONG-CODES'); g.click('#code-form .main'); g.wait_for_selector('.err:has-text("setup code")')
        g.fill('[name=code]', open(data + '/setup-code.txt').read().strip()); g.click('#code-form .main'); g.wait_for_selector('#first-form'); shot(g, '02-first'); g.fill('[name=household]', 'Oak Street House'); g.fill('[name=username]', 'sam'); g.fill('[name=password]', PW)
        g.click('#first-form .main'); g.wait_for_selector('.err:has-text("which one is you")'); g.locator('.picks label', has_text='Sam').click(); g.click('#first-form .main'); g.wait_for_selector('.home'); shot(g, '03-in'); assert not g.locator('#gate').count()
        # a saved copy from an older version, missing any one thing, never stops the app from opening
        for k in g.evaluate("Object.keys(JSON.parse(localStorage['hc.state']))"):
            for tab in ('today', 'chores', 'meals', 'recipes', 'shopping'):
                if tab != 'today' and k not in ('stores', 'topics', 'items', 'recipes', 'plan', 'chores', 'settings'): continue
                n = len(errs); g.evaluate("([k, t]) => { const s = JSON.parse(localStorage['hc.state']); delete s[k]; localStorage['hc.state'] = JSON.stringify(s); location.hash = t; }", [k, tab]); g.evaluate("k => { const s = JSON.parse(localStorage['hc.state']); delete s[k]; localStorage['hc.state'] = JSON.stringify(s); }", k); g.reload(); g.wait_for_function("t => document.body.dataset.tab === t && document.querySelector('#view').children.length && JSON.parse(localStorage['hc.state'] || '{}').members", arg=tab, timeout=5000); g.wait_for_timeout(120); assert len(errs) == n, (k, tab, errs[n:])
        g.evaluate("location.hash = 'today'")
        for t in ('chores', 'meals', 'recipes', 'shopping'): g.click(f'#tabs a[href="#{t}"]'); g.wait_for_timeout(150)
        g.wait_for_selector('text=Secret Sauce'); assert g.locator('.chip').all_inner_texts()[1:4] == ['Smith’s', 'Costco', 'Amazon'], g.locator('.chip').all_inner_texts(); shot(g, '04-stores')
        settings(g); shot(g, '05-settings'); g.locator('#sheet [data-act=invite][data-kind=join]').scroll_into_view_if_needed(); shot(g, '06-people'); g.click('#sheet [data-act=invite][data-kind=join]'); g.wait_for_selector('#invite-link'); shot(g, '07-invite'); to_riley = link(g)
        settings(g); g.click('#sheet [data-act=invite][data-kind=home]'); g.wait_for_selector('text=set up their own household'); to_home = link(g)
        r = page(is_mobile=True, has_touch=True, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)'); r.goto(to_riley); r.wait_for_selector('h1:has-text("Join Oak Street House")'); assert 'join' not in r.url; shot(r, '08-join'); r.fill('[name=username]', 'riley'); r.fill('[name=password]', PW); r.click('#join-form .main'); r.wait_for_selector('text=Put it on your Home Screen'); shot(r, '09-home-screen'); r.click('#sheet .main'); r.wait_for_selector('.home')
        h = page(1280, 800); h.goto(to_home); h.wait_for_selector('h1:has-text("Start your household")'); shot(h, '10-new-home'); h.fill('[name=name]', 'Casey'); h.fill('[name=household]', 'Elm House'); h.fill('[name=username]', 'casey'); h.fill('[name=password]', PW); h.click('#join-form .main'); h.wait_for_selector('.home'); shot(h, '11-new-in'); assert 'Riley' not in h.inner_text('body')
        h.click('#tabs a[href="#shopping"]'); h.fill('#qi', 'purple paint'); h.keyboard.press('Enter'); h.wait_for_selector('text=Purple Paint'); assert 'Secret' not in h.inner_text('body'); settings(h); assert not h.locator('text=Other households').count(); shot(h, '12-new-settings'); h.click('#sheet [data-act=close]')
        r.click('#tabs a[href="#shopping"]'); r.wait_for_selector('text=Secret Sauce'); assert 'Purple' not in r.inner_text('body')
        settings(g); g.locator('text=Other households').scroll_into_view_if_needed(); shot(g, '13-households'); assert 'Elm House' in g.inner_text('#sheet'); g.click('#sheet [data-act=resets]'); g.wait_for_selector('.li:has-text("riley")'); shot(g, '14-resets'); g.locator('#sheet .li', has_text='riley').click(); g.wait_for_selector('#invite-link'); reset = link(g)
        # a link that's opened while signed in says so; a used one is refused kindly
        g.evaluate(f"location.href={json.dumps(reset)}"); g.wait_for_selector('#toast >> text=already signed in'); x = page(); x.goto(to_riley); x.wait_for_selector('text=already used'); shot(x, '15-used'); x.fill('[name=username]', 'riley'); x.fill('[name=password]', 'wrong one'); x.click('#login-form .main'); x.wait_for_selector('.err:has-text("don’t match")')
        x.goto(reset); x.wait_for_selector('h1:has-text("new password")'); shot(x, '16-reset'); x.fill('[name=password]', 'four green geese'); x.click('#join-form .main'); x.wait_for_selector('.home')
        r.click('#tabs a[href="#chores"]'); r.reload(); r.wait_for_selector('#login-form')  # the old phone was signed out
        # someone from another household signs in on the same phone: nothing is left over
        r.fill('[name=username]', 'casey'); r.fill('[name=password]', PW); r.click('#login-form .main'); r.wait_for_selector('text=Put it on your Home Screen'); r.click('#sheet .main'); r.click('#tabs a[href="#shopping"]'); r.wait_for_selector('text=Purple Paint'); assert 'Secret' not in r.inner_text('body') and 'Secret' not in r.evaluate('JSON.stringify(localStorage)')
        # changes made with no signal survive being signed out in the meantime
        x.click('#tabs a[href="#shopping"]'); x.context.set_offline(True); x.fill('#qi', 'offline oats'); x.keyboard.press('Enter'); x.wait_for_selector('#offline:not([hidden])'); keep = x.context.cookies(); x.context.clear_cookies(); x.context.set_offline(False); x.wait_for_selector('#login-form', timeout=20000); shot(x, '17-login'); x.fill('[name=username]', 'riley'); x.fill('[name=password]', 'four green geese'); x.click('#login-form .main'); x.wait_for_selector('.home, .chip'); g.reload(); g.evaluate("location.hash='shopping'"); g.wait_for_selector('text=Offline Oats')
        settings(x); x.click('#sheet [data-act=new-password]'); x.fill('[name=current]', 'four green geese'); x.fill('#pw-form [name=password]', 'five blue whales'); x.click('[aria-label="Show new password"]'); assert [x.get_attribute(f'#pw-form [name={n}]', 'type') for n in ('current', 'password')] == ['password', 'text']; shot(x, '18-password'); x.click('#pw-form .main'); x.wait_for_selector('text=Password changed'); settings(x); x.click('[data-act=sign-out]'); x.click('[data-act=sign-out]'); x.wait_for_selector('#login-form'); assert x.evaluate("Object.keys(localStorage).filter(k => k !== 'hc.theme').length") == 0
        d = page(color_scheme='dark'); d.goto(U); d.wait_for_selector('#login-form'); shot(d, '19-dark')
        # a password can be shown and hidden again, without losing what's typed or the keyboard
        d.fill('[name=password]', PW); d.focus('[name=password]'); d.click('[aria-label="Show password"]'); assert d.get_attribute('[name=password]', 'type') == 'text' and d.input_value('[name=password]') == PW; assert d.evaluate('document.activeElement.name') == 'password'; shot(d, '20-shown')
        d.click('[aria-label="Hide password"]'); assert d.get_attribute('[name=password]', 'type') == 'password' and d.input_value('[name=password]') == PW
    assert not errs, errs; print('All steps passed')
finally: srv.terminate()
