"""Exercise the built desk with an isolated browser and a completely mocked origin."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
ORIGIN = 'https://notes.test'
SEED = json.loads((ROOT / 'server/content/seed.json').read_text(encoding='utf8'))
NOTES = [
    {**note, 'id': i, 'createdAt': note['updatedAt'], 'summary': note['body'][:60]}
    for i, note in enumerate(SEED, 1)
]


def fixture_manifest():
    return dict(brand=dict(name='Portal', url='https://example.org'), applications={
        'portal': dict(slug='portal', name='Portal', url='https://example.org'),
        'notes': dict(slug='notes', name='Notes', url=ORIGIN),
    })


def respond(route):
    request = route.request
    url = urlsplit(request.url)
    if request.url == os.environ.get('VITE_ECOSYSTEM_URL'):
        return route.fulfill(json=fixture_manifest(), headers={'Access-Control-Allow-Origin': '*'})
    if url.hostname != 'notes.test':
        return route.abort()
    path = url.path
    if request.method != 'GET':
        return route.fulfill(status=405)
    if path == '/api/v1/me':
        return route.fulfill(json=dict(local=True, owner=True, signedIn=True, notebooks=True))
    if path == '/api/v1/notes':
        return route.fulfill(json=dict(notes=NOTES, total=len(NOTES)))
    if path.startswith('/api/v1/notes/'):
        return route.fulfill(json=NOTES[int(path.split('/')[-1]) - 1])
    file = (DIST / path.lstrip('/')).resolve()
    if not file.is_relative_to(DIST) or not file.is_file():
        file = DIST / 'index.html'
    return route.fulfill(path=file)


def exercise_switcher(page, local):
    url = os.environ.get('VITE_ECOSYSTEM_URL')
    if not url or local:
        page.goto(ORIGIN + ('/local' if local else '/notes/2'))
        expect(page.locator('.eco-switcher')).to_have_count(0)
        page.close()
        return
    manifest = fixture_manifest()
    calls = []

    def serve_manifest(route):
        calls.append(route.request.url)
        if len(calls) == 3:
            return route.abort()
        manifest['applications']['portal']['name'] = f'门户 {len(calls)}'
        route.fulfill(json=manifest, headers={
            'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Date',
            'Cache-Control': 'public, max-age=120', 'Date': formatdate(now, usegmt=True),
        })

    from email.utils import formatdate
    from time import time
    now = int(time())
    page.clock.set_fixed_time(now)
    page.route(url, serve_manifest)
    page.goto(ORIGIN + ('/local' if local else '/notes/2'))
    toggle = page.locator('.eco-switcher summary')
    first = page.locator('.eco-switcher strong').first
    expect(toggle).to_be_visible()
    expect(first).to_have_text('门户 1')
    for _ in range(2):
        toggle.click()
        expect(page.locator('.eco-switcher ul')).to_have_css('animation-name', 'none')
        expect(first).to_have_text('门户 1')
        toggle.click()
    assert len(calls) == 1
    now += 121
    page.clock.set_fixed_time(now)
    toggle.click()
    expect(first).to_have_text('门户 2')
    toggle.click()
    now += 121
    page.clock.set_fixed_time(now)
    with page.expect_event('requestfailed', predicate=lambda request: request.url == url):
        toggle.click()
    expect(first).to_have_text('门户 2')
    toggle.click()
    toggle.click()
    expect(first).to_have_text('门户 4')
    page.close()


def exercise(page):
    page.set_default_timeout(5000)
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    dialog = page.locator('.note-dialog')
    page.get_by_label('更多操作', exact=True).click()
    page.locator('.properties [data-kind="trash"]').click()
    expect(dialog.locator('button')).to_have_text(['删除', '取消'])
    expect(dialog.locator('svg')).to_have_count(0)
    expect(dialog.locator('.destructive')).to_have_css('background-color', 'rgb(207, 34, 46)')
    expect(dialog.locator('.cancel')).to_be_focused()
    page.keyboard.press('Enter')
    expect(dialog).to_have_count(0)
    head = content.locator('.ink-h2').first
    expect(head).to_be_visible()
    expect(content.locator('table')).to_be_visible()
    for selector in ['.pagebar button', '.rail button', '.colophon button', '.typeset'] + (['.eco-switcher summary'] if os.environ.get('VITE_ECOSYSTEM_URL') else []):
        expect(page.locator(selector).first).to_have_css('cursor', 'default')
    expect(content).to_have_css('cursor', 'text')
    expect(content.locator('td').first).to_have_css('cursor', 'text')
    expect(page.locator('.rail-handle')).to_have_css('cursor', 'col-resize')
    head.hover()
    box = head.bounding_box()
    head.click()
    assert head.bounding_box() == box
    assert '## 文本与列表' not in content.inner_text()
    expect(content.locator('.ink-strong').first).to_have_text('加粗')
    cell = content.locator('td').first
    cell.click()
    page.keyboard.press('Control+a')
    page.keyboard.insert_text('单元格编辑')
    page.keyboard.press('Tab')
    expect(cell).to_have_text('单元格编辑')
    source = page.get_by_label('切换源码模式', exact=True)
    source.click()
    expect(page.locator('.raw')).to_be_visible()
    expect(content).to_contain_text('## 文本与列表')
    expect(content).to_contain_text('| 单元格编辑 |')
    source.click()
    expect(cell).to_have_text('单元格编辑')
    head.click()
    page.keyboard.press('Control+End')
    before = content.inner_text()
    page.keyboard.press('Control+Shift+k')
    page.get_by_label('查找笔记').fill('双链笔记的思路')
    page.keyboard.press('Enter')
    # With only a caret, the nearest word becomes the link's display text.
    expect(content.locator('.ink-wiki').last).to_have_text('问题')
    expect(content.locator('.ink-wiki').last).to_have_attribute('data-note', '双链笔记的思路')
    page.keyboard.press('Control+z')
    assert content.inner_text() == before
    page.get_by_role('button', name='文件', exact=True).click()
    for trigger, panel in [
        ('更多操作', '.properties'), ('格式与插入', '.insert'),
        ('新建笔记本', '.dialog'),
    ] + ([('切换应用', '.eco-switcher ul')] if os.environ.get('VITE_ECOSYSTEM_URL') else []):
        page.get_by_label(trigger, exact=True).click()
        expect(page.locator(panel)).to_be_visible()
        page.mouse.click(770, 24)
        expect(page.locator(panel)).not_to_be_visible()
    page.get_by_label('搜索笔记', exact=True).click()
    expect(page.locator('.search-panel')).to_be_visible()
    page.mouse.click(35, 22)
    expect(page.locator('.search-panel')).not_to_be_visible()
    for item in page.locator('.rail .here, .outline-lines .reading').all():
        assert item.evaluate("""e => [null, '::before'].every(p => {
          const s=getComputedStyle(e,p)
          return s.borderLeftWidth==='0px' && !(p && s.content!=='none' && s.width==='3px')
        })""")
    for width, height in [(1280, 800), (800, 1100), (390, 800), (320, 650)]:
        page.set_viewport_size(dict(width=width, height=height))
        page.get_by_label('对照阅读', exact=True).tap()
        expect(page.locator('.reference .notes-markdown')).to_be_visible()
        assert page.evaluate("""() => document.body.scrollWidth<=innerWidth &&
          document.querySelector('.desk').scrollHeight<=innerHeight &&
          ['.manuscript','.reference-scroll'].every(s=>{
            const b=document.querySelector(s).getBoundingClientRect()
            return b.width>100 && b.height>100 && b.bottom<=innerHeight
          })""")
        page.get_by_label('关闭对照', exact=True).tap()
        page.get_by_label('更多操作', exact=True).tap()
        page.touchscreen.tap(width-278 if width>920 else 9, 240)
        expect(page.locator('.properties')).not_to_be_visible()
    page.get_by_label('切换笔记库', exact=True).tap()
    page.locator('.rail nav button').first.tap()
    # The public note has unsaved edits, so leaving it asks before discarding.
    expect(dialog.locator('button')).to_have_text(['保存', '放弃修改', '取消'])
    expect(dialog.locator('svg')).to_have_count(0)
    expect(dialog.locator('p')).to_have_text('是否保存对此文档所做的修改？如果不保存，本次修改将丢失。')
    expect(dialog.locator('.primary')).to_be_focused()
    assert dialog.evaluate('d => d.scrollWidth <= d.clientWidth')
    page.get_by_role('button', name='放弃修改').click()
    expect(page.locator('.wb')).to_be_visible()
    page.get_by_label('切换笔记库', exact=True).tap()
    page.locator('.rail nav button').filter(has_text='全部笔记').tap()
    expect(page.locator('.index-row')).to_have_count(len(NOTES))


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        for local in (False, True):
            switcher = browser.new_page(service_workers='block')
            switcher.route('**/*', respond)
            switcher.on('pageerror', lambda error: errors.append(str(error)))
            exercise_switcher(switcher, local)
        page = browser.new_page(has_touch=True, is_mobile=True, service_workers='block')
        page.route('**/*', respond)
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        browser.close()
    assert not errors, errors
    print('PASS: stable layout, table input, source toggle, links, undo, dismissal, touch layouts')
