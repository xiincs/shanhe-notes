"""Selection toolbar and inline Markdown roundtrip on an isolated note."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import NOTES, ORIGIN, respond


def exercise(page):
    page.set_default_timeout(4000)
    body = '第一段\n下划文字\n删除文字\n高亮文字\n==**重点**==\n`==代码==`\n```txt\n<u>代码</u> ==代码==\n```'
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.goto(ORIGIN + '/notes/2')
    editor = page.locator('.cm-content')
    bar = page.locator('.float-tools')
    press = page.keyboard.press
    def select(index):
        editor.locator('.cm-line').nth(index).click()
        press('Home')
        press('Shift+End')
        expect(bar).to_be_visible()
    select(1)
    buttons = bar.get_by_role('button')
    expect(buttons).to_have_count(8)
    for button in buttons.all():
        button.hover()
        expect(button).to_have_css('cursor', 'default')
        page.wait_for_function("""b => {
          const s = getComputedStyle(b, '::after')
          return s.visibility === 'visible' && s.content === JSON.stringify(b.ariaLabel)
        }""", arg=button.element_handle())
    for index, (label, style, text) in enumerate([
        ('下划线','u','下划文字'), ('删除线','del','删除文字'), ('高亮','mark','高亮文字')
    ], 1):
        select(index)
        button = bar.get_by_role('button',name=label)
        styled = editor.locator('.cm-line').nth(index).locator('.ink-' + style)
        button.click()
        expect(styled).to_have_text(text)
        button.click()
        expect(styled).to_have_count(0)
        button.click()
        expect(styled).to_have_text(text)
    expect(editor.locator('.ink-mark')).to_have_count(2)
    switch = page.get_by_label('切换源码模式', exact=True)
    switch.click()
    expected = body.replace('下划文字','<u>下划文字</u>').replace('删除文字','~~删除文字~~').replace('高亮文字','==高亮文字==')
    expect(editor.locator('.cm-line')).to_have_text(expected.splitlines())
    switch.click()
    page.get_by_label('阅读模式', exact=True).click()
    md = page.locator('.notes-markdown')
    expect(md.locator('u')).to_have_text('下划文字')
    expect(md.locator('del')).to_have_text('删除文字')
    expect(md.locator('mark')).to_have_text(['高亮文字','重点'])
    expect(md.locator('mark strong')).to_have_text('重点')
    page.get_by_label('退出阅读模式', exact=True).click()
    switch.click()
    editor.click()
    press('Control+a')
    page.keyboard.insert_text('- 甲\n- 乙\n\n正文')
    press('Control+a')
    highlight = bar.get_by_role('button', name='高亮')
    highlight.click()
    expect(editor.locator('.cm-line')).to_have_text(['- ==甲==', '- ==乙==', '', '==正文=='])
    highlight.click()
    expect(editor.locator('.cm-line')).to_have_text(['- 甲', '- 乙', '', '正文'])
    expect(buttons).to_have_count(6)
    for label in ('添加链接', '行内代码'):
        expect(bar.get_by_role('button', name=label)).to_have_count(0)
    lines = editor.locator('.cm-line')
    original = ['## 字体', '', '- 中文标题', '- 英文界面', '> 1. 代码']
    page.keyboard.insert_text('\n'.join(original))
    press('Control+a')
    bar.get_by_role('button', name='加粗').click()
    bold = ['## **字体**', '', '- **中文标题**', '- **英文界面**', '> 1. **代码**']
    expect(lines).to_have_text(bold)
    bar.get_by_role('button', name='斜体').click()
    expect(lines).to_have_text([line.replace('**', '***') for line in bold])
    press('Control+i')
    expect(lines).to_have_text(bold)
    press('Control+b')
    expect(lines).to_have_text(original)
    switch.click()
    press('Control+a')
    bar.get_by_role('button', name='斜体').click()
    expect(editor.locator('.ink-em')).to_have_count(4)


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(service_workers='block')
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        browser.close()
    assert not errors, errors
    print('PASS: toolbar tips, format toggles, source, preview and literal code')
