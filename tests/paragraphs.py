"""Exercise live paragraph boundaries against the same isolated origin as interaction.py."""
import os

from playwright.sync_api import expect, sync_playwright

from interaction import NOTES, ORIGIN, respond


BODY = '\n甲乙\n\n丙丁\n\n\n正文\n\n- [ ] 任务\n\n## 代码\n\n```go\nx\n\ny\n```\n  \n尾段\n'


def exercise(page):
    page.set_default_timeout(5000)
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': BODY}))
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    gaps = content.locator('.ink-space')
    expect(gaps).to_have_count(6)
    assert gaps.evaluate_all('els => els.every(e => !e.isContentEditable && e.offsetHeight > 0)')
    press = page.keyboard.press

    def at(line, column=1):
        expect(page.locator('.caret-position')).to_have_text(f'行 {line}，列 {column}')

    gaps.nth(3).tap()
    at(11, 4)
    press('ArrowLeft')
    at(9, 9)
    press('ArrowRight')
    at(11, 4)
    page.keyboard.insert_text('示例')
    expect(content.locator('.ink-h2')).to_have_text('示例代码')
    page.keyboard.press('Control+z')
    # Another undo can restore the selection saved before the edit, on a separator rendered only as spacing.
    press('Control+Home')

    gaps.first.click()
    at(4)
    press('ArrowUp')
    at(2)
    press('ArrowDown')
    at(4)
    press('ArrowLeft')
    at(2, 3)
    press('Enter')
    at(4)
    press('Backspace')
    at(2, 3)
    press('Delete')
    expect(content).to_contain_text('甲乙丙丁')
    press('Control+z')
    press('ArrowRight')
    at(4)
    press('End')
    press('ArrowRight')
    at(6)
    page.keyboard.insert_text('可编辑')
    expect(content).to_contain_text('可编辑')
    press('Control+z')

    content.locator('.ink-code-row').nth(1).click()
    at(15)
    press('ArrowUp')
    at(14)
    press('ArrowDown')
    at(15)
    assert content.evaluate('''e => {
        const lines = [...e.querySelectorAll('.cm-line')].filter(line => !line.textContent && !line.classList.contains('ink-fence-end'))
        return lines.length === 4 && lines.every(line => line.offsetHeight ===
          e.querySelector(line.classList.contains('ink-code-row') ? '.ink-code-row' : '.cm-line:not(:first-child)').offsetHeight)
    }''')
    source = page.get_by_label('切换源码模式', exact=True)
    source.click()
    raw = page.locator('.raw .cm-line')
    expect(raw).to_have_count(len(BODY.split('\n')))
    assert raw.all_text_contents() == BODY.split('\n')
    raw.nth(2).click()
    at(3)
    source.click()
    at(4)
    source.click()
    raw.nth(2).click()
    page.keyboard.insert_text('临时')
    source.click()
    press('Control+z')
    at(4)
    expect(gaps).to_have_count(6)


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(has_touch=True, service_workers='block')
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        browser.close()
    assert not errors, errors
    print('PASS: paragraph gaps, caret navigation, editable blanks, code, source roundtrip, undo')
