"""Exercise inline Mermaid editing with the built app and isolated note data."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import NOTES, ORIGIN, respond


def exercise(page):
    body = '```mermaid\ngraph LR\nA --> B\n```\n\n正文\n\n~~~Mermaid\ninvalid\n~~~\n尾段'
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    diagrams = content.locator('.md-diagram')
    svg = diagrams.locator('svg')
    rows = content.locator('.ink-code-row')
    press = page.keyboard.press
    expect(diagrams).to_have_count(2)
    expect(svg).to_be_visible(timeout=15000)
    expect(diagrams.last.locator('pre')).to_contain_text('invalid')
    svg.click()
    expect(rows).to_have_text(['graph LR', 'A --> B'])
    rows.last.click()
    press('End')
    page.keyboard.type(' --> C')
    content.get_by_text('正文', exact=True).click()
    expect(svg).to_contain_text('C')
    diagrams.last.locator('pre').click()
    expect(rows).to_have_text('invalid')
    press('End')
    press('Shift+Home')
    page.keyboard.insert_text('graph TD\nX --> Y')
    page.locator('.caret-position').click()
    expect(svg).to_have_count(2)
    expect(svg.last).to_contain_text('Y')
    content.get_by_text('尾段', exact=True).click()
    press('Control+End')
    press('Enter')
    page.keyboard.type('```mer')
    press('Enter')
    page.keyboard.insert_text('graph LR\nP --> Q')
    expect(rows).to_have_text(['graph LR', 'P --> Q'])
    press('Enter')
    press('Enter')
    page.keyboard.insert_text('图后')
    expect(svg).to_have_count(3)
    expect(svg.last).to_contain_text('Q')
    page.get_by_label('切换源码模式', exact=True).click()
    expect(content.locator('.cm-line')).to_have_text(body.replace('A --> B','A --> B --> C')
        .replace('invalid','graph TD\nX --> Y').splitlines() + ['```mermaid','graph LR','P --> Q','```','图后'])


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(service_workers='block')
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        browser.close()
    assert not errors, errors
    print('PASS: Mermaid preview, inline edit, error recovery, creation and source roundtrip')
