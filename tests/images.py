"""Exercise image selection and conversion in an isolated editor."""
import os
from base64 import b64encode, b64decode
from io import BytesIO
from zipfile import ZipFile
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


def exercise_svg_import(page):
    archive = BytesIO()
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">'
           '<rect width="200" height="100" fill="red"/></svg>')
    with ZipFile(archive, 'w') as z:
        z.writestr('diagram.md', '# Diagram\n\n![vector](assets/chart.svg)')
        z.writestr('assets/chart.svg', svg)
    page.goto(ORIGIN + '/local')
    page.locator('.cm-content').wait_for()
    page.locator('input[type=file][multiple]').set_input_files(
        dict(name='diagram.zip', mimeType='application/zip', buffer=archive.getvalue()))
    image = page.locator('.typeset img[alt="vector"]')
    expect(image).to_be_visible()
    assert image.evaluate('''async img => {
        await img.decode()
        const blob = await (await fetch(img.src)).blob()
        return [img.naturalWidth === 2 * img.naturalHeight, blob.type, await blob.text()]
    }''') == [True, 'image/svg+xml', svg]


def exercise_wechat(page):
    requests = []
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': 'start'}))

    def serve(route):
        requests.append(route.request.headers.get('referer'))
        route.fulfill(path=DIST / 'brand.svg')

    page.route('https://mmecoa.qpic.cn/**', serve)
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    content.click()
    page.keyboard.press('Control+a')
    content.evaluate("""el => {
        const data = new DataTransfer()
        data.setData('text/html', '<p><img alt="Image" src="placeholder.gif" data-src="https://mmecoa.qpic.cn/a/640?wx_fmt=png&amp;from=appmsg#imgIndex=1"></p><p>end</p>')
        el.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}))
    }""")
    expect(content.locator('.typeset img')).to_be_visible()
    assert requests and all(value is None for value in requests), requests
    page.get_by_label('切换源码模式', exact=True).click()
    expect(content).to_contain_text('![](https://mmecoa.qpic.cn/')


def exercise_image_download(page):
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': 'start'}))
    downloads = []
    uploads = []
    page.route('**/api/v1/admin/wechat-image?*', lambda route: downloads.append(route))
    def upload(route):
        uploads.append(route.request.post_data_buffer)
        route.fulfill(json={'url': '/media/abcdefghijklmnop.gif'})
    page.route('**/api/v1/admin/media', upload)
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    expect(content).to_be_visible()
    page.get_by_label('切换源码模式', exact=True).click()
    content.click()
    page.keyboard.press('Control+a')
    content.evaluate("""el => {
        const data = new DataTransfer()
        data.setData('text/html', '<p><img alt="Image" src="https://mmecoa.qpic.cn/a#imgIndex=1"></p><p><img alt="caption" src="https://mmecoa.qpic.cn/a#imgIndex=2"></p><p>end</p>')
        el.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}))
    }""")
    page.keyboard.press('Control+Home')
    page.keyboard.type('prefix ')
    assert len(downloads) == 1
    gif = b64decode('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==')
    downloads[0].fulfill(content_type='image/gif', body=gif)
    expect(content).to_contain_text('prefix ![](/media/abcdefghijklmnop.gif)')
    expect(content).to_contain_text('![caption](/media/abcdefghijklmnop.gif)')
    assert len(uploads) == 1 and gif in uploads[0]


def exercise_data_images(page):
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle r="20"/></svg>'
    src = 'data:image/svg+xml;base64,' + b64encode(svg).decode()
    body = f'start\n\n![]({src})\n\n![]\\({src})\n\nend'
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.goto(ORIGIN + '/notes/2')
    images = page.locator('.cm-content .typeset img')
    expect(images).to_have_count(2)
    for image in images.all():
        expect(image).to_have_js_property('naturalWidth', 40)
        expect(image).to_have_js_property('naturalHeight', 40)


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(service_workers='block')
        page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=ORIGIN)
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        exercise_svg_import(page)
        exercise_wechat(browser.new_page(service_workers='block'))
        exercise_data_images(browser.new_page(service_workers='block'))
        exercise_image_download(browser.new_page(service_workers='block'))
        browser.close()
    assert not errors, errors
    print('PASS: image selection, zoom, undo, syntax switching, removal and SVG ZIP import')
