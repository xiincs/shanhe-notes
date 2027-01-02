"""Verify an isolated local workspace at a running loopback server.
Optionally pass NOTES_FIXTURE pointing to a real one-note ZIP with images.
No note bodies are sent to a server.
"""
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile
from tempfile import TemporaryDirectory
import base64
import os
import re
import json

from playwright.sync_api import expect, sync_playwright

origin = 'http://127.0.0.1:4191'
sample_png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')


def build_sample(path):
    with ZipFile(path, 'w') as z:
        z.writestr('示例.md', '# 示例\n\n## 第一节\n\n**定理：**中文\n\n<img src="assets/a.png" alt="图片" style="zoom:50%;" />\n\n## 第二节\n\n正文')
        z.writestr('assets/a.png', sample_png)


def verify(page, temp):
    fixture = os.environ.get('NOTES_FIXTURE')
    bundle = Path(fixture) if fixture else temp/'sample.zip'
    if not fixture:
        build_sample(bundle)
    with ZipFile(bundle) as z:
        filename = next(name for name in z.namelist() if name.endswith('.md'))
        expected = z.read(filename).decode('utf-8-sig').replace('\r\n','\n')
        count = sum(name.lower().endswith('.png') for name in z.namelist())
    title = Path(filename).stem
    topics = re.findall(r'^#+\s+(.+)', expected, re.M)
    page.set_default_timeout(10000)
    # Give the browser a temporary save destination in place of a native dialog.
    page.add_init_script("""window.showSaveFilePicker = async () => ({
      createWritable: async () => new WritableStream({write(blob) {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = 'archive.zip'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      }})
    })""")
    page.goto(origin+'/local')
    page.locator('.cm-content').wait_for()
    page.evaluate('navigator.serviceWorker.ready.then(() => true)')
    page.wait_for_function('navigator.serviceWorker.controller != null')
    page.context.set_offline(True)
    page.reload()
    expect(page.locator('.ink-h2').first).to_be_visible()
    page.locator('input[type=file][multiple]').set_input_files(bundle)
    expect(page.locator('.outline-root')).to_have_text(title)
    # The root is a filename shortcut. All Markdown headings, including the H1,
    # remain separate navigation targets after import.
    expect(page.locator('.outline-jump')).to_have_count(len(topics))
    if not fixture:
        expect(page.locator('.outline-jump').first).to_have_text(title)
    expect(page.get_by_label('保存笔记')).to_have_text('已存本机')
    page.reload()
    expect(page.locator('.outline-root')).to_have_text(title)
    expect(page.locator('.cm-content .ink-h1')).to_have_text(title)
    page.wait_for_function('document.querySelector(".typeset img")?.naturalWidth>0')
    pic=page.locator('.typeset img').first
    assert pic.evaluate('img=>img.style.zoom')=='0.5'
    assert '**' not in page.locator('.cm-content').inner_text()[:200]
    pic.click()
    expect(page.locator('.ink-image-source')).to_contain_text('50%')
    pic.click(button='right')
    page.get_by_role('menuitem', name='缩放图片').hover()
    page.get_by_role('menuitem', name='150%', exact=True).click()
    expect(pic).to_have_css('zoom','1.5')
    page.keyboard.press('Control+z')
    expect(pic).to_have_css('zoom','0.5')
    page.get_by_label('阅读与排版').click()
    page.get_by_label('增大字号').click()
    page.get_by_text('宽松',exact=True).click()
    page.keyboard.press('Escape')
    expect(page.locator('.cm-scroller')).to_have_css('font-size','15px')
    page.reload()
    expect(page.locator('.cm-scroller')).to_have_css('font-size','15px')
    page.get_by_label('阅读与排版').click()
    page.get_by_text('恢复默认').click()
    page.keyboard.press('Escape')
    expect(page.locator('.cm-scroller')).to_have_css('font-size','14px')
    if fixture:
        dest = page.locator('.outline-jump').nth(23)
        dest.click()
        page.wait_for_timeout(700)
        here = page.locator('.ink-heading').filter(has_text=dest.inner_text()).first
        expect(here).to_be_in_viewport()
        print('Jump',dest.inner_text(),here.bounding_box()['y'])
    page.locator('.outline-root').click()
    page.wait_for_timeout(550)
    page.get_by_label('更多操作',exact=True).click()
    with page.expect_download() as capture:
        page.get_by_text('导出文档与图片 (.zip)',exact=True).click()
    output=temp/'out.zip'
    capture.value.save_as(output)
    with ZipFile(output) as z:
        assert z.testzip() is None
        data=z.read(filename).decode()
        assert sum(name.startswith('assets/') for name in z.namelist()) == count
        urls = re.findall(r'(?:src="|\]\()(assets/[^")]+)',data)
        assert len(urls)>=count and all(path in z.namelist() for path in urls)
        clean=lambda s:re.sub(r'assets/[^")]+', 'assets/image',s)
        assert clean(data) == clean(expected)
        with ZipFile(bundle) as original:
            for name in original.namelist():
                if name.lower().endswith('.png'):
                    assert z.read(name) == original.read(name), name
        assert data == expected
    print(f'PASS: {len(topics)} headings, {count} image files, offline reload, image zoom, undo, settings, ZIP roundtrip')
    page.keyboard.press('F8')
    expect(page.locator('.pagebar')).not_to_be_visible()
    page.keyboard.press('Escape')
    page.get_by_label('新建笔记', exact=True).click()
    page.get_by_label('文件名', exact=True).fill('临时测试')
    page.get_by_label('文件名', exact=True).press('Enter')
    page.keyboard.insert_text('离线正文')
    expect(page.get_by_label('保存笔记')).to_have_text('已存本机')
    page.reload()
    expect(page.locator('.cm-content')).to_contain_text('离线正文')
    keys = page.evaluate('''async () => (await Promise.all((await caches.keys()).map(async k =>
       (await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname)))).flat()''')
    assert '/' in keys and not any(k.startswith(('/media/','/api/')) for k in keys)
    print('PASS: new local note, offline persistence, static-only service worker cache')


if __name__ == '__main__':
    errors=[]
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        b=pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER','msedge'))
        p=b.new_page(viewport={'width':1440,'height':940})
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.on('request',lambda r:errors.append(r.url) if r.method!='GET' or '/api/' in r.url else None)
        verify(p,Path(tmp))
        b.close()
    assert not errors,errors
