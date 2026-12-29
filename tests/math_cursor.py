import os
from playwright.sync_api import sync_playwright, expect
from interaction import NOTES, ORIGIN, respond


def exercise(page):
    body = r"""intro

$$
\frac{1}{2}
$$

text

$$
\boxed{2n-1}
$$

**验证：**
- $n=1$ ✓
- $n=2$ ✓
- $n=4$ ✓
- $n=8$ ✓

end"""
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.goto(ORIGIN + '/notes/2')
    expect(page.locator('.cm-content .katex-display')).to_have_count(2)
    page.evaluate('document.fonts.ready')
    rows = page.locator('.cm-line').filter(has_text='✓')
    expect(rows).to_have_count(4)
    for i in range(4):
        row = rows.nth(i)
        row.scroll_into_view_if_needed()
        box = row.bounding_box()
        page.mouse.click(box['x'] + box['width'] - 20, box['y'] + box['height'] / 2)
        assert row.evaluate("el => el.contains(getSelection().focusNode)"), i


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        exercise(browser.new_page(service_workers='block'))
        browser.close()
