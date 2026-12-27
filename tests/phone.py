"""Regression coverage for touch controls and the desktop breakpoint."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import ORIGIN, respond

def check_selection(page, selector):
    line = page.locator(selector).first
    line.dispatch_event('pointerdown', dict(pointerType='touch', isPrimary=True))
    # Wait past the app's long-press timer, then simulate WebView's contextmenu.
    page.wait_for_timeout(550)
    expect(page.locator('.context-menu')).to_have_count(0)
    assert line.evaluate("""el => el.dispatchEvent(new MouseEvent('contextmenu',
        { bubbles: true, cancelable: true }))""")
    expect(page.locator('.context-menu,.float-tools')).to_have_count(0)
    line.dispatch_event('pointerup', dict(pointerType='touch', isPrimary=True))

def check_bars(page):
    for selector in ['.pagebar', '.colophon']:
        bar = page.locator(selector)
        expect(bar).to_be_visible()
        assert bar.evaluate("""bar => {
          const buttons = [...bar.querySelectorAll('button')].filter(b => b.offsetWidth)
          return bar.scrollWidth <= bar.clientWidth && bar.offsetHeight <= 50 &&
            buttons.every(b => b.offsetWidth >= 43 && b.offsetHeight >= 43 &&
              b.scrollWidth <= b.clientWidth + 1)
        }"""), bar.inner_text()

def run(page):
    page.set_default_timeout(4500)
    page.route('**/*', respond)
    page.goto(ORIGIN + '/notes/2')
    expect(page.locator('.cm-content')).to_be_visible()
    def tap(name):
        page.get_by_label(name, exact=True).tap()
    for width, height in [(320, 650), (360, 804), (412, 915), (844, 390)]:
        page.set_viewport_size(dict(width=width, height=height))
        expect(page.locator('.desk[data-phone]')).to_be_visible()
        if width == 360:
            check_selection(page, '.cm-line')
        check_bars(page)
        tap('切换源码模式')
        check_bars(page)
        tap('阅读模式')
        expect(page.locator('.reader')).to_be_visible()
        if width == 360:
            check_selection(page, '.reader p')
        check_bars(page)
        tap('阅读与排版')
        expect(page.locator('.appearance')).to_be_visible()
        tap('阅读与排版')
        tap('退出阅读模式')
        tap('切换笔记库')
        page.locator('.rail-foot [data-opener=account]').tap()
        sheet = page.locator('.menu.account')
        expect(sheet).to_be_visible()
        expect(page.locator('.curtain.dim')).to_be_visible()
        expect(sheet).to_have_css('bottom','0px')
        tap('关闭账户面板')
        expect(sheet).not_to_be_visible()
    page.set_viewport_size(dict(width=1280, height=800))
    expect(page.locator('.desk[data-phone]')).to_have_count(0)
    expect(page.locator('.file-extension')).to_be_visible()
    expect(page.locator('.colophon')).to_contain_text('阅读模式')
    expect(page.locator('.pagebar [aria-label="对照阅读"]')).to_be_visible()
    page.locator('.cm-line').first.click(button='right')
    expect(page.locator('.context-menu')).to_be_visible()

if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        run(browser.new_page(has_touch=True, is_mobile=True, service_workers='block'))
        browser.close()
    print('PASS: phone editing, reading, account sheet and desktop controls')
