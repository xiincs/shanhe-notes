"""Code fence interactions on the isolated notes origin."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import NOTES, ORIGIN, respond


def exercise(page):
    page.set_default_timeout(3000)
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': '正文'}))
    page.add_init_script("navigator.clipboard.writeText = async text => window.copied = text")
    page.goto(ORIGIN + '/notes/2')
    editor = page.locator('.cm-content')
    editor.click()
    press = page.keyboard.press
    type_text = page.keyboard.type
    source = page.get_by_label('切换源码模式', exact=True)
    menu = page.get_by_role('listbox', name='代码语言')
    press('Control+End')
    press('Enter')
    type_text('```')
    expect(menu).to_be_visible()
    expect(menu.get_by_role('option').first).to_have_css('cursor', 'default')
    page.wait_for_function("""() => {
        const header = document.querySelector('.ink-fence-start')
        const list = document.querySelector('.cm-tooltip [role=listbox]')
        if (!header || !list) return false
        const x = header.getBoundingClientRect().left + parseFloat(getComputedStyle(header).paddingLeft)
        const rect = list.getBoundingClientRect()
        return Math.abs(rect.left - x) < 2 && rect.top > 0 &&
          rect.bottom <= document.querySelector('.manuscript').getBoundingClientRect().bottom + 1
    }""")
    initial_x = menu.bounding_box()['x']
    assert 'DM Sans' in menu.get_by_role('option').first.evaluate('e => getComputedStyle(e).fontFamily')
    type_text('py')
    expect(menu.get_by_role('option').first).to_contain_text('python')
    expect(menu).to_be_in_viewport()
    assert abs(menu.bounding_box()['x'] - initial_x) < 2
    press('Enter')
    type_text('print(1)')
    press('Enter')
    press('Enter')
    page.keyboard.insert_text('尾段')
    expect(editor.locator('.ink-code-row')).to_have_text('print(1)')
    editor.get_by_role('button', name='复制代码').click()
    expect(editor).to_contain_text('已复制')
    assert page.evaluate('window.copied') == 'print(1)'
    source.click()
    lines = page.locator('.raw .cm-line')
    assert lines.all_text_contents() == ['正文', '```python', 'print(1)', '```', '尾段'], lines.all_text_contents()
    press('Control+End')
    press('Enter')
    type_text('```')
    press('ArrowDown')
    press('ArrowDown')
    press('Tab')
    type_text('let a = 1')
    press('Enter')
    press('Enter')
    type_text('after')
    assert lines.all_text_contents()[-4:] == ['```typescript', 'let a = 1', '```', 'after'], lines.all_text_contents()
    source.click()
    expect(editor.get_by_role('button', name='退出代码块')).to_have_count(0)
    editor.locator('.ink-code-row').first.click()
    press('End')
    press('Enter')
    press('Enter')
    page.keyboard.insert_text('新段')
    source.click()
    assert lines.all_text_contents()[3:7] == ['```', '', '新段', '尾段'], lines.all_text_contents()
    source.click()
    press('Control+End')
    press('Enter')
    type_text('```js')
    menu.get_by_role('option').first.click()
    type_text('  foo')
    press('Enter')
    press('Shift+Enter')
    type_text('bar')
    editor.get_by_role('button', name='复制代码').last.click()
    page.wait_for_function("window.copied.includes('bar')")
    copied = page.evaluate('window.copied')
    assert copied.startswith('  foo') and len(copied.splitlines()) == 3, copied
    press('Enter')
    press('Enter')
    type_text('```py')
    press('Escape')
    expect(menu).to_be_hidden()
    press('Enter')
    type_text('x')
    press('Enter')
    press('Enter')
    type_text('end')
    source.click()
    assert lines.all_text_contents()[-4:] == ['```py', 'x', '```', 'end'], lines.all_text_contents()
    press('Control+End')
    page.keyboard.insert_text('\n````md\n```\nx')
    press('Enter')
    press('Enter')
    type_text('outside')
    assert lines.all_text_contents()[-5:] == ['````md', '```', 'x', '````', 'outside'], lines.all_text_contents()
    source.click()
    editor.get_by_role('button', name='复制代码').last.click()
    page.wait_for_function("window.copied === '```\\nx'")


def check_bottom(page):
    page.set_viewport_size({'width': 1100, 'height': 620})
    press = page.keyboard.press
    press('Control+End')
    page.keyboard.insert_text('\n正文' * 30)
    press('Enter')
    page.keyboard.type('```')
    for width in [1100, 390]:
        page.set_viewport_size({'width': width, 'height': 620})
        page.wait_for_function("""width => {
            const header = [...document.querySelectorAll('.ink-fence-start')].at(-1).getBoundingClientRect()
            const list = document.querySelector('.cm-tooltip [role=listbox]')?.getBoundingClientRect()
            return list && list.right <= width && Math.abs(header.left + 15 - list.left) < 2 &&
              Math.abs(header.top - list.bottom) < 14 && list.height >= 150
        }""", arg=width, timeout=3000)


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(service_workers='block')
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        check_bottom(page)
        browser.close()
    assert not errors, errors
    print('PASS: language completion, code exit and copy')
