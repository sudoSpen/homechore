"""Browser walkthrough at phone and computer sizes. Needs Python with Playwright and Pillow.
   python3 test/walk.py [output folder]     Fails on script errors, sideways scrolling, or a broken step."""
import subprocess, os, sys, shutil, time, json, urllib.request, tempfile
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots'; os.makedirs(OUT, exist_ok=True)
data = tempfile.mkdtemp(); PORT = '8099'; U = 'http://localhost:' + PORT; errs = []
srv = subprocess.Popen(['node', 'src/server.js'], cwd=ROOT, env={**os.environ, 'DATA_DIR': data, 'PORT': PORT, 'TZ': 'America/Denver', 'STARTER_RECIPES': '0', 'CHORE_PACK': '1'}, stderr=subprocess.DEVNULL); time.sleep(1.5)
def api(m, p, b=None, me=''):
    r = urllib.request.Request(U + '/api' + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'x-homechore': '1', 'x-member': me, 'content-type': 'application/json'}); return json.load(urllib.request.urlopen(r))
def art(name, w, h, a, b):  # plain shapes stand in for photos
    im = Image.new('RGB', (w, h), a); d = ImageDraw.Draw(im); d.ellipse((w * .3, h * .2, w * .7, h * .75), fill=b); d.rectangle((0, h * .8, w, h), fill=b); im.save(f'{data}/{name}.jpg'); return f'{data}/{name}.jpg'
try:
    with sync_playwright() as p:
        br = p.chromium.launch()
        def page(w, h, **k):
            c = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1.5, **k); g = c.new_page(); g.set_default_timeout(7000); g.on('pageerror', lambda e: errs.append(str(e))); return g
        def shot(g, n, t=400): g.wait_for_timeout(t); g.screenshot(path=f'{OUT}/{n}.png')
        tab = lambda g, t: g.click(f'#tabs a[href="#{t}"]')
        g = page(390, 844, is_mobile=True, has_touch=True); g.goto(U); g.locator('[name=names]').nth(0).fill('Sam'); g.locator('[name=names]').nth(1).fill('Riley'); g.click('#setup .main'); g.wait_for_selector('.li.card'); shot(g, '01-today-new')
        A, B = [m['id'] for m in api('GET', '/state')['members']]; T = api('GET', '/state')['today']
        # photos go through the same picker people use
        g.click('[data-act=photo][data-kind=me]'); g.set_input_files('#crop-file', art('a', 900, 1300, '#7fc8f8', '#ff9f6e')); g.wait_for_selector('#cropper:not([hidden])'); g.fill('#zoom', '1.6')
        bx = g.locator('#crop').bounding_box(); g.mouse.move(bx['x'] + 90, bx['y'] + 90); g.mouse.down(); g.mouse.move(bx['x'] + 120, bx['y'] + 150); g.mouse.up(); shot(g, '02-crop'); g.click('#photo-form .main'); g.wait_for_selector('.crew .face img')
        g.click('.prompt [data-kind=house]'); g.set_input_files('#crop-file', art('h', 1600, 1000, '#9fd4ff', '#5a9e4b')); g.wait_for_selector('#cropper:not([hidden])'); g.click('#photo-form .main'); g.wait_for_selector('.band.photo'); assert g.locator('.prompt').count() == 0
        r = api('POST', '/recipes', {'title': 'Sheet pan chicken fajitas', 'servings': 4, 'total_min': 35, 'ingredients': '1 1/2 lb chicken breasts\n3 bell peppers\n8 flour tortillas', 'steps': 'Slice.\nRoast.'}, A)['id']; r2 = api('POST', '/recipes', {'title': 'Baked ziti', 'servings': 8, 'favorite': True, 'ingredients': '1 lb ziti\n3 cups marinara'}, A)['id']
        api('POST', '/plan', {'date': T, 'meal': 'dinner', 'recipe_id': r}, A); api('POST', '/plan', {'date': T, 'meal': 'lunch', 'title': 'Leftovers'}, A); shot(g, '03-today', 900)
        g.evaluate("location.hash='recipes'"); g.wait_for_selector('.tag:has-text("each")'); shot(g, '30-worth'); g.locator('.li', has_text='fajitas').click(); g.wait_for_selector('.facts2'); shot(g, '31-recipe'); g.click('[data-act=costs]'); shot(g, '32-costs'); g.locator('#sheet .li', has_text='chicken').click(); g.fill('[name=price]', '2.99'); g.fill('[name=amount]', '1 lb'); shot(g, '33-price'); g.click('#price-form .main'); g.wait_for_selector('text=Price saved'); g.locator('.li', has_text='fajitas').click(); g.click('[data-act=health]'); shot(g, '34-health'); g.click('[data-act=close]'); tab(g, 'meals'); g.wait_for_selector('.spend')
        # points go up one at a time
        tab(g, 'chores'); shot(g, '04-chores'); g.click('[data-act=new-chore]'); g.fill('[name=title]', 'Feed the dog'); [g.click('[data-act=bump][data-id="1"]') for _ in range(3)]; g.click('[data-act=bump][data-id="-1"]'); assert g.input_value('[name=points]') == '3'; g.locator('.step').scroll_into_view_if_needed(); shot(g, '05-points'); g.click('#chore-form button.main'); g.wait_for_selector('text=Chore added'); g.wait_for_timeout(300)
        c = next(c for c in api('GET', '/state')['chores'] if c['title'] == 'Feed the Dog'); assert c['points'] == 3
        g.click('[data-act=new-chore]'); g.fill('[name=title]', 'Wipe counters'); g.select_option('[name=repeat]', 'asneeded'); assert not g.locator('[name=next_due]').is_visible(); shot(g, '37-asneeded'); g.click('#chore-form button.main'); g.wait_for_selector('.li.card:has-text("Wipe Counters")')
        g.locator('.li.card', has_text='Wipe Counters').locator('.check').click(); g.wait_for_selector('#toast >> text=Wipe Counters done'); g.wait_for_selector('.li.card:has-text("Wipe Counters"):has-text("last done today")'); g.locator('.li.card', has_text='Wipe Counters').scroll_into_view_if_needed(); shot(g, '38-whenever')
        order = [h for h in g.locator('.cols h2').all_inner_texts()]; assert order == ['Overdue', 'Today', 'Whenever', 'Tomorrow', 'Coming up'], order
        # the celebration, frame by frame
        g.locator('.li.card', has_text='Dishes').locator('.check').click(); g.wait_for_selector('#party'); [shot(g, f'06-party-{i}', t) for i, t in enumerate((90, 160, 330))]; g.wait_for_selector('#toast >> text=Dishes done'); shot(g, '07-after', 250)
        g.click('#toast button'); g.wait_for_selector('text=Put back'); assert g.locator('.li.card', has_text='Dishes').count() == 1
        # forgot to check it off last night
        api('POST', '/chores', {'title': 'Lock Up', 'repeat_type': 'days', 'repeat_every': 7, 'next_due': min(c['next_due'] for c in api('GET', '/state')['chores'] if c['next_due']), 'mode': 'anyone'}, A); g.wait_for_selector('.li.card:has-text("Lock Up")')
        g.locator('.li.card', has_text='Lock Up').locator('.grow').click(); g.wait_for_selector('#when'); g.locator('#when .picks label', has_text='Yesterday').click(); shot(g, '39-when'); g.click(f'[data-act=done-by][data-who="{A}"]'); g.wait_for_selector('#toast >> text=Lock Up done yesterday'); g.click('#toast button:has-text("Undo")'); g.wait_for_selector('.li.card:has-text("due yesterday"):has-text("Lock Up")')
        g.locator('.li.card', has_text='Lock Up').locator('.check').click(); g.wait_for_selector('#toast button:has-text("It was yesterday")'); shot(g, '40-late'); g.click('#toast button:has-text("It was yesterday")'); g.wait_for_selector('text=counted for yesterday')
        while True:  # finish everything due and expect the big finish
            due = [c for c in api('GET', '/state')['chores'] if c['next_due'] and c['next_due'] <= T]
            if not due: break
            g.locator('.li.card', has_text=due[0]['title']).locator('.check').click()
            if due[0]['turn'] == B: g.wait_for_selector('.doers'); shot(g, '08-who'); g.click(f'[data-act=done-by][data-who="{B}"]')
            g.wait_for_selector(f'#toast >> text={due[0]["title"]} done')
        g.wait_for_selector('.finale'); shot(g, '08-finale', 700); g.wait_for_selector('.finale', state='detached')
        assert api('GET', '/scores')['week'][B]['points'] == 3  # Riley got credit for Riley's chore
        g.locator('.li.card', has_text='Hang the picture').locator('.grow').click(); g.click(f'[data-act=done-by][data-who="{B}"]'); g.wait_for_selector('#toast >> text=done by Riley')
        g.click('[data-act=ctab][data-id=history]'); g.click('[data-act=entry] >> nth=0'); g.wait_for_selector('#entry-form'); g.click('[data-act=unlog]'); g.wait_for_selector('.gone'); shot(g, '09-history'); g.click('[data-act=ctab][data-id=scores]'); g.wait_for_selector('.score'); shot(g, '10-scores')
        c = api('POST', '/stores', {'name': 'Costco'}, A)['id']; api('POST', '/items', {'text': '2 lb chicken'}, A); api('POST', '/items', {'text': 'milk', 'store_id': c}, A)
        for i, t in enumerate(('meals', 'recipes', 'shopping')): tab(g, t); shot(g, f'1{i + 1}-{t}')
        # a pasted list: these addresses are blocked here, so only the links are kept
        g.evaluate("location.hash='recipes'"); g.click('[data-act=new-recipe]'); g.click('[data-act=list-import]'); shot(g, '15-list'); g.fill('[name=text]', 'Lentils\nhttp://localhost/x\n\nCurry\nhttps://192.168.0.1/y\n\nHummus\nhttp://127.0.0.1:1/z'); g.click('#list-form .main'); g.wait_for_selector('.err:has-text("No links")'); g.fill('[name=text]', 'Lentils\nhttps://recipes.invalid/lentils\n\nHummus\nhttps://recipes.invalid/hummus'); g.click('#list-form .main'); g.wait_for_selector('text=2 recipes couldn’t be read'); shot(g, '15-bare'); g.locator('.li', has_text='Lentils').click(); g.wait_for_selector('text=You can still bring it in'); shot(g, '15-one'); g.click('[data-act=paste-page]'); g.fill('#paste-form [name=text]', 'Menu\nLentil Pot\nIngredients\n1 cup lentils\n2 carrots\nInstructions\nSimmer everything until soft.\nNotes\nNice.'); shot(g, '41-paste'); g.click('#paste-form .main'); g.wait_for_selector('#recipe-form'); assert g.input_value('[name=ingredients]') == '1 cup lentils\n2 carrots' and g.input_value('[name=title]') == 'Lentils'; g.click('#recipe-form button.main'); g.wait_for_selector('text=Recipe saved')
        # the bookmark, run on another site's page
        v = page(900, 700); v.goto(U); v.click('.big:has-text("Sam")'); v.evaluate("location.hash='recipes'"); v.click('[data-act=new-recipe]'); v.click('[data-act=sender]'); shot(v, '42-sender'); code = v.get_attribute('[data-act=sender-hint]', 'href')
        import urllib.parse; v.route('https://food.invalid/**', lambda r5: r5.fulfill(content_type='text/html', body='<title>Pea Soup</title><script type="application/ld+json">{"@graph":[{"@type":"Recipe","name":"Pea Soup","recipeYield":"4","recipeIngredient":["2 cups peas","1 onion"],"recipeInstructions":[{"@type":"HowToStep","text":"Blend it."}]}]}</script>')); v.goto('https://food.invalid/pea'); v.evaluate(urllib.parse.unquote(code[len('javascript:'):])); v.wait_for_selector('#recipe-form'); assert v.input_value('[name=title]') == 'Pea Soup' and v.input_value('[name=source_url]') == 'https://food.invalid/pea'; v.close()
        for r3 in api('GET', '/state')['recipes']: (r3['bare'] or r3['title'] == 'Lentils') and api('DELETE', '/recipes/' + r3['id'], {})
        # sides: never suggested as dinner, easy to add to one
        g.evaluate("location.hash='recipes'"); g.click('[data-act=new-recipe]'); g.click('[data-act=blank-recipe]'); g.fill('[name=title]', 'Caesar salad'); g.locator('.picks label', has_text='Full meal').click(); g.locator('.picks label', has_text='Side').click(); g.locator('.picks label', has_text='Salad').click(); shot(g, '16-tags'); g.click('#recipe-form button.main'); g.wait_for_selector('.tag:has-text("Side, Salad")'); shot(g, '17-recipes')
        tab(g, 'meals'); g.locator('.addmeal[data-meal=dinner]').first.click() if g.locator('.addmeal[data-meal=dinner]').count() else (g.click('[data-act=week][data-id="1"]'), g.locator('.addmeal[data-meal=dinner]').first.click()); g.wait_for_selector('text=Suggested'); assert 'Caesar' not in g.inner_text('#picks'); g.locator('#picks .li', has_text='Baked ziti').click()
        g.click('#toast button:has-text("Add a side")'); g.wait_for_selector('#picks .li:has-text("Caesar salad")'); assert 'Ziti' not in g.inner_text('#picks'); shot(g, '18-side'); g.locator('#picks .li', has_text='Caesar salad').click(); g.wait_for_selector('.meal.extra:has-text("Caesar salad")'); shot(g, '19-meal')
        assert g.locator('.subs .meal.extra', has_text='Caesar salad').count() == 1
        g.locator('.snacks .addmeal').click(); g.fill('#pq', 'Pretzels'); g.locator('#picks .li', has_text='saved for next time').click(); g.wait_for_selector('.snacks .meal:has-text("Pretzels")')
        g.evaluate("location.hash='recipes'"); g.click('[data-act=new-recipe]'); shot(g, '19-add'); g.click('[data-act=new-snack]'); g.fill('[name=name]', 'String cheese'); g.select_option('[name=store_id]', label='Costco'); g.click('#snack-form .btn.main'); g.wait_for_selector('.li:has-text("From Costco")'); shot(g, '19-library'); g.locator('.li', has_text='String cheese').click(); g.wait_for_selector('#snack-form'); shot(g, '19-snackitem'); g.click('[data-act=snack-week]'); g.wait_for_selector('text=Snack added. 1 item'); tab(g, 'meals'); g.click('[data-act=week][data-id="-1"]'); g.locator('.snacks .addmeal').click(); g.wait_for_selector('.dummy, #picks .li, #picks p'); shot(g, '19-snackpick'); g.click('[data-act=close]'); g.click('[data-act=week][data-id="1"]'); g.locator('.snacks').scroll_into_view_if_needed(); shot(g, '19-snacks')
        tab(g, 'shopping'); g.wait_for_selector('text=For Baked ziti'); assert 'All Items' in g.locator('.chip').first.inner_text(); assert g.locator('.li', has_text='Milk').locator('.tag').inner_text() == 'Costco'; shot(g, '19-shopping')
        g.locator('.chip', has_text='Costco').click(); assert g.locator('#view .li').count() == 2; g.locator('.chip', has_text='All items').click()
        g.locator('.li', has_text='Chicken breasts').locator('.amt').click(); g.wait_for_selector('#amounts'); assert g.input_value('[name=whole0]') == '1' and g.locator('[name=frac0]:checked').get_attribute('value') == '0.5'; shot(g, '35-amount')
        g.click('#amounts [data-act=bump][data-id="1"]'); g.locator('#amounts .picks label', has_text='¾').click(); g.click('#item-form .main'); g.wait_for_selector('.li:has-text("Chicken breasts") .amt:has-text("2¾ lb")')
        g.locator('.li', has_text='Chicken breasts').locator('.grow').click(); g.fill('[name=name]', 'Chicken breast'); g.click('#item-form .main'); g.wait_for_selector('.li:has-text("Chicken breast") .amt:has-text("2¾ lb")')
        g.locator('.li', has_text='Milk').locator('.check').click(); g.click('[data-act=clear]'); g.wait_for_selector('text=Buy again'); g.wait_for_timeout(300); shot(g, '19-again'); g.type('#qi', '2 mi'); g.wait_for_selector('.matches'); shot(g, '19-match'); g.locator('.matches .li', has_text='Milk').click(); g.wait_for_selector('.li:has-text("Milk") .tag:has-text("Costco")')
        api('POST', '/plan', {'date': T, 'meal': 'dinner', 'title': 'Garlic bread', 'extra': True}, A); tab(g, 'today'); g.wait_for_selector('.with:has-text("Garlic bread")'); shot(g, '19-today')
        tab(g, 'today'); g.click('[data-act=settings]'); g.wait_for_selector('text=House photo'); shot(g, '14-settings'); g.click('[data-act=pantry]'); g.fill('#pantry-form [name=name]', 'flour'); g.press('#pantry-form [name=name]', 'Enter'); g.wait_for_selector('#staples >> text=Flour'); assert g.locator('#pantry-form .btn svg').count() == 1; shot(g, '36-staples'); g.click('[data-act=unstaple][data-name="Olive Oil"]'); g.wait_for_selector('#staples .li:has-text("Olive Oil")', state='detached'); g.click('#toast button'); g.wait_for_selector('#staples .li:has-text("Olive Oil")'); g.click('[data-act=close]'); g.click('[data-act=settings]'); g.wait_for_selector('text=House photo'); g.click(f'[data-act=ren][data-kind=members][data-id="{B}"]'); g.wait_for_selector('.portrait'); shot(g, '15-person')
        d = page(1280, 860); d.goto(U); shot(d, '20-who'); d.click('.big:has-text("Riley")'); d.wait_for_selector('.home')
        for t in ('today', 'chores', 'meals', 'shopping'): tab(d, t); shot(d, f'21-desk-{t}')
        k = page(390, 844, color_scheme='dark'); k.goto(U); k.click('.big:has-text("Sam")')
        for t in ('today', 'chores', 'meals', 'recipes', 'shopping'): tab(k, t); shot(k, f'22-dark-{t}')
        k.locator('#tabs a[href="#chores"]').click(); k.locator('.li.card .grow').first.click(); shot(k, '23-dark-sheet'); k.click('[data-act=close]'); tab(k, 'today'); k.click('[data-act=settings]'); k.locator('.picks label', has_text='Light').click(); assert k.evaluate('document.documentElement.dataset.theme') == 'light'; k.reload(); k.wait_for_selector('.home'); assert k.evaluate('document.documentElement.dataset.theme') == 'light'
        # an iPhone keyboard: the visible area shrinks and slides, and the X has to stay in it
        kc = br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True); kc.add_init_script("const v = new EventTarget(); Object.assign(v, { height: 844, offsetTop: 0, width: 390 }); Object.defineProperty(window, 'visualViewport', { value: v }); window.keyboard = (h, t) => { v.height = h; v.offsetTop = t; v.dispatchEvent(new Event('resize')); v.dispatchEvent(new Event('scroll')); };")
        y = kc.new_page(); y.set_default_timeout(7000); y.on('pageerror', lambda e: errs.append(str(e))); y.goto(U); y.click('.big:has-text("Sam")')
        for open_it, field in (("location.hash='chores'", '[name=notes]'), ("location.hash='recipes'", '[name=steps]')):
            y.evaluate(open_it); y.click('[data-act=new-chore]' if 'chores' in open_it else '[data-act=new-recipe]')
            if 'recipes' in open_it: y.click('[data-act=blank-recipe]')
            y.focus(field)
            for h, t in ((470, 0), (470, 210), (470, 374), (430, 120)):
                y.evaluate(f'keyboard({h}, {t})'); y.wait_for_timeout(90); y.evaluate("document.querySelector('#sheet-body').scrollTop = 0"); x = y.locator('[data-act=close]').bounding_box(); q5 = y.locator('#sheet').bounding_box()
                assert t <= x['y'] and x['y'] + x['height'] <= t + h, (h, t, x); assert abs(q5['y'] + q5['height'] - (t + h)) < 2, q5
            y.screenshot(path=f'{OUT}/43-keyboard.png'); y.click('[data-act=close]'); y.evaluate('keyboard(844, 0)'); assert not y.evaluate("document.querySelector('#sheet').open") and y.evaluate("!document.activeElement.matches('input, textarea, select')")
        y.evaluate("location.hash='shopping'"); y.wait_for_selector('#qi'); y.focus('#qi'); y.locator('.li .grow').first.evaluate('e => e.click()'); y.wait_for_selector('#item-form'); y.focus('[name=name]'); y.click('[data-act=close]'); y.wait_for_timeout(100); assert y.evaluate("!document.activeElement.matches('input, textarea, select')"), 'keyboard came back'; kc.close()
        z = page(390, 844); z.goto(U); z.click('.big:has-text("Riley")'); tab(z, 'chores'); z.click('[data-act=pack]'); shot(z, '44-pack'); z.click('#pack-form .main'); z.wait_for_selector('text=Added 18 chores'); z.wait_for_selector('.li.card:has-text("Mopping")'); z.locator('.li.card', has_text='Mopping').scroll_into_view_if_needed(); shot(z, '45-added')
        z.locator('.li.card', has_text='Mopping').locator('.grow').click(); z.wait_for_selector('.doers'); shot(z, '46-mop'); z.click('[data-act=edit-chore]'); assert z.input_value('[name=weeks]') == '2' and z.input_value('[name=wday]') == '6'; shot(z, '47-edit'); z.click('#chore-form button.main'); z.wait_for_selector('text=Chore saved'); mop = next(c for c in api('GET', '/state')['chores'] if c['title'] == 'Mopping'); assert (mop['repeat_type'], mop['repeat_every'], mop['repeat_days'], mop['next_due'], mop['mode']) == ('weeks', 2, [6], '2027-01-09', 'rotate'), mop
        for who5 in ('Casey', 'Drew', 'Max', 'Noor'): api('POST', '/members', {'name': who5})
        u = page(390, 844); u.goto(U); u.click('[data-act=new-me]'); u.fill('[name=name]', 'Toby'); shot(u, '48-new'); u.click('#ren-form .main'); u.wait_for_selector('.home'); shot(u, '49-seven'); tab(u, 'chores'); u.locator('.li.card', has_text='Mopping').locator('.grow').click(); u.wait_for_selector('.doers'); assert u.locator('.doer').count() == 7; shot(u, '50-who7')
        s = page(320, 640); s.goto(U); s.click('.big:has-text("Sam")'); q = page(390, 844, reduced_motion='reduce'); q.goto(U); q.click('.big:has-text("Sam")'); tab(q, 'chores'); q.locator('.li.card', has_text='Anyone').locator('.check').first.click(); q.wait_for_selector('#toast >> text=done'); assert q.locator('#party').count() == 0
        for g2, w in ((s, 320), (g, 390), (d, 1280), (page(1920, 1000), 1920)):
            if w == 1920: g2.goto(U); g2.click('.big:has-text("Sam")')
            if w == 390: g2.click('[data-act=close]')
            for t in ('today', 'chores', 'meals', 'recipes', 'shopping'):
                g2.evaluate(f"location.hash='{t}'"); g2.wait_for_timeout(150); sw = g2.evaluate('document.documentElement.scrollWidth')
                if sw > w: errs.append(f'{t} scrolls sideways at {w} ({sw})')
        br.close()
finally: srv.terminate(); shutil.rmtree(data, ignore_errors=True)
print('PROBLEMS' if errs else 'All steps passed', *errs, sep='\n'); sys.exit(bool(errs))
