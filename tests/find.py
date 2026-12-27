"""Find and replace in the editor, using the isolated notes fixture."""
import os

from playwright.sync_api import expect, sync_playwright
from interaction import NOTES, ORIGIN, respond


def exercise(page):
    page.set_default_timeout(3000)
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={
        **NOTES[1], 'body': 'Alpha alpha alphabet 第二段 alpha',
    }))
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    content.click()
    press = page.keyboard.press
    press('Control+Home')
    press('Control+f')
    panel = page.locator('.note-find')
    field = panel.locator('[main-field]')
    count = panel.locator('output')
    button = lambda name: panel.locator('button[name=' + name + ']')
    expect(field).to_be_focused()
    field.fill('alpha')
    expect(count).to_have_text('1 / 4')
    press('Shift+Enter')
    expect(count).to_have_text('4 / 4')
    press('Enter')
    expect(count).to_have_text('1 / 4')
    button('wholeWord').click()
    expect(count).to_have_text('1 / 3')
    button('caseSensitive').click()
    expect(count).to_have_text('1 / 2')
    button('regexp').click()
    field.fill('[')
    expect(count).to_have_text('正则有误')
    expect(button('next')).to_be_disabled()
    field.fill('xyz')
    expect(count).to_have_text('无匹配')
    field.fill('(alpha)')
    button('expand').click()
    replacement = panel.locator('[name=replace]')
    replacement.fill('X$1')
    press('Enter')
    expect(content).to_contain_text('Alpha Xalpha alphabet 第二段 alpha')
    replacement.fill('Y')
    button('replaceAll').click()
    expect(content).to_contain_text('Alpha Xalpha alphabet 第二段 Y')
    press('Escape')
    expect(panel).to_be_hidden()
    press('Control+z')
    expect(content).to_contain_text('Alpha Xalpha alphabet 第二段 alpha')
    press('Control+z')
    expect(content).to_contain_text('Alpha alpha alphabet 第二段 alpha')
    press('Control+f')
    field.fill('alpha')
    page.set_viewport_size({'width': 360, 'height': 720})
    button('expand').click()
    assert panel.evaluate('el => el.scrollWidth <= el.clientWidth')
    button('select').click()
    page.keyboard.insert_text('Z')
    expect(content).to_contain_text('Alpha Z alphabet 第二段 Z')


def long_note(page):
    page.set_viewport_size({'width': 1024, 'height': 680})
    body = '开头目标' + '\n\n普通段落' * 180 + '\n\n末尾目标'
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': body}))
    page.goto(ORIGIN + '/notes/2')
    page.locator('.cm-content').click(position={'x': 80, 'y': 10})
    page.evaluate("document.documentElement.dataset.theme = 'night'")
    page.keyboard.press('Control+Home')
    page.keyboard.press('Control+f')
    panel = page.locator('.note-find')
    panel.locator('[main-field]').fill('目标')
    page.keyboard.press('Enter')
    expect(panel.locator('output')).to_have_text('2 / 2')
    current = page.locator('.cm-searchMatch-selected')
    expect(current).to_be_in_viewport()
    assert current.bounding_box()['y'] < panel.bounding_box()['y']
    current.click()
    expect(panel).to_be_visible()
    page.keyboard.press('Escape')
    expect(panel).to_be_hidden()


if __name__ == '__main__':
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        page = browser.new_page(service_workers='block')
        page.on('pageerror', lambda error: errors.append(str(error)))
        exercise(page)
        other = browser.new_page(service_workers='block')
        other.route('**/*', respond)
        other.on('pageerror', lambda error: errors.append(str(error)))
        long_note(other)
        browser.close()
    assert not errors, errors
    print('PASS: editor find and replace')
