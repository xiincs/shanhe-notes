"""Check the same disclosure in the editor, reader and print copy."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import NOTES, ORIGIN, respond

example = """<details>
<summary>xxx</summary>

yyy
zzz

</details>"""
body = example + """

[跳转](#标题)

<details><summary>**更多**</summary>
## 标题

<details open><summary>子项</summary>内容</details>
</details>

~~~html
""" + example + """
~~~
"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
    page = browser.new_page(service_workers='block')
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.goto(ORIGIN + '/notes/2')
    for root in ['.cm-content', '.reader']:
        if root == '.reader':
            page.get_by_role('button', name='阅读模式', exact=True).click()
        sections = page.locator(root + ' .notes-markdown details')
        expect(sections).to_have_count(3)
        first = sections.first
        expect(first.locator('summary')).to_have_text('xxx')
        expect(first.locator('p')).to_be_hidden()
        first.locator('summary').click()
        expect(first.locator('p')).to_be_visible()
        assert first.locator('p').inner_text() == 'yyy\nzzz'
        first.locator('summary').click()
        expect(first.locator('p')).to_be_hidden()
        expect(sections.nth(1).locator('summary strong')).to_have_text('更多')
        expect(sections.last).to_have_js_property('open', True)
        if root == '.cm-content':
            page.locator('.cm-content [data-link]').first.click()
            expect(page.locator('.cm-content details h2')).to_be_visible()
    page.locator('.reader a[href="#标题"], .reader a[href^="#%"]').first.click()
    expect(page.locator('.reader details h2')).to_be_visible()
    page.evaluate('''() => {
        window.showSaveFilePicker = undefined
        window.print = () => { window.printed = document.querySelectorAll('.print-copy details[open]').length }
    }''')
    page.keyboard.press('Control+p')
    page.wait_for_function('window.printed === 3')
    assert not errors, errors
    browser.close()
    print('PASS: details, summary, Markdown, nested disclosure, code example, jump and print')
