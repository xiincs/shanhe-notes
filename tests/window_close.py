"""Run against the built Windows UI with an isolated WebView message bridge."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os

from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify(page, origin):
    page.add_init_script("""
        window.chrome.webview = new EventTarget()
        chrome.webview.postMessage = message => {
            if (message === 'close-approved') window.approved = true
        }
    """)
    editor = page.locator('.cm-content')
    dialog = page.get_by_role('dialog')
    backup = "localStorage.getItem('shanhe:device:tab:' + localStorage.getItem('shanhe:device:last'))"

    def edit_and_close(text="测试修改"):
        page.goto(origin)
        editor.click()
        page.keyboard.insert_text(text)
        page.wait_for_function(backup + ' !== null')
        page.evaluate("""chrome.webview.dispatchEvent(
            new MessageEvent('message', {data: {requestClose: true}}))""")
        expect(dialog.get_by_role('button')).to_have_text(['保存', '放弃修改', '取消'])

    edit_and_close()
    page.wait_for_timeout(900)  # Wait beyond the local autosave interval.
    dialog.get_by_text('放弃修改', exact=True).click()
    page.wait_for_function('window.approved')
    assert page.evaluate(backup) is None
    page.reload()
    expect(editor).not_to_contain_text('测试修改')
    expect(page.get_by_text('恢复为副本')).to_have_count(0)

    edit_and_close()
    page.reload()  # Simulate losing the WebView without an approved close.
    expect(page.get_by_text('恢复为副本')).to_be_visible()
    page.get_by_text('放弃', exact=True).click()

    edit_and_close()
    dialog.get_by_text('取消', exact=True).click()
    expect(page.get_by_label('保存笔记')).to_have_text('已存本机')
    assert not page.evaluate('window.approved')
    page.reload()
    expect(editor).to_contain_text('测试修改')

    edit_and_close('手动保存')
    dialog.get_by_role('button', name='保存', exact=True).click()
    page.wait_for_function('window.approved')
    assert page.evaluate(backup) is None
    page.reload()
    expect(editor).to_contain_text('手动保存')


if __name__ == '__main__':
    web = Path(__file__).resolve().parents[1] / 'dist-native/ShanheNotes/web'
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(web))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(channel=os.getenv('NOTES_BROWSER', 'msedge'))
        page = browser.new_page()
        page.set_default_timeout(5000)
        try:
            verify(page, f'http://127.0.0.1:{server.server_port}/')
        finally:
            browser.close()
            server.shutdown()
