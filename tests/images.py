"""Exercise image selection and conversion in an isolated editor."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import DIST, NOTES, ORIGIN, respond


def exercise(page):
    page.set_default_timeout(3500)
    source = '![示例](<assets/示例 (1).svg> "标题")'
    body = '前文\n\n' + source + '\n\n后文'
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.route('**/assets/*.svg', lambda route: route.fulfill(path=DIST / 'brand.svg'))
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    image = content.locator('.typeset img')
    code = content.locator('.ink-image-source')

    def action(name, option):
        image.click(button='right')
        page.get_by_role('menuitem', name=name).hover()
        page.get_by_role('menuitem', name=option, exact=True).click()

    image.click()
    expect(code).to_have_text(source)
    assert page.evaluate('getSelection().toString()') == source
    image.click(button='right')
    page.get_by_role('menuitem', name='复制图片地址').click()
    assert page.evaluate('navigator.clipboard.readText()') == 'assets/示例 (1).svg'
    action('缩放图片', '50%')
    expect(code).to_have_text('<img src="assets/示例 (1).svg" alt="示例" title="标题" style="zoom:50%;" />')
    expect(image).to_have_css('zoom', '0.5')
    action('缩放图片', '150%')
    expect(code).to_contain_text('zoom:150%;')
    page.keyboard.press('Control+z')
    expect(image).to_have_css('zoom', '0.5')
    content.get_by_text('后文', exact=True).click()
    expect(code).to_have_count(0)
    action('切换图片语法', 'Markdown（重置缩放）')
    expect(code).to_have_text(source)
    action('切换图片语法', 'HTML <img>')
    expect(code).to_have_text('<img src="assets/示例 (1).svg" alt="示例" title="标题" />')
    image.click()
    page.keyboard.press('Delete')
    expect(image).to_have_count(0)
    expect(content).to_contain_text('后文')


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(service_workers='block')
        page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=ORIGIN)
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        browser.close()
    assert not errors, errors
    print('PASS: image selection, zoom, undo, syntax switching and removal')
