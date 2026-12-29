"""Run against Vite --mode device --host 127.0.0.1 --port 5299 with VITE_NOTES_SITE=https://notes.test."""
import os
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.getenv('NOTES_BROWSER', 'msedge'))
    page = browser.new_page(viewport={'width': 1440, 'height': 940})
    page.set_default_timeout(6000)
    page.on('pageerror', lambda e: print(e))
    page.add_init_script("""
      localStorage.setItem('shanhe:session','mock')
      const host = new EventTarget()
      window.chrome = window.chrome || {}
      window.chrome.webview = host
      host.postMessage = cmd => {
        if (!cmd.startsWith('local:') || ['local:dirty','local:clean'].includes(cmd)) return
        const data = cmd === 'local:start'
          ? {names:['sample.md'], selected:0, directories:[], folder:'test'}
          : {name:'sample.md',content:'sample text',imageToken:'test'}
        queueMicrotask(() => host.dispatchEvent(new MessageEvent('message',{data})))
      }
      const original = window.fetch
      window.sent = []
      window.fetch = (url, init) => {
        if (!String(url).startsWith('https://notes.test/')) return original(url,init)
        const note = JSON.parse(init.body)
        sent.push(note)
        if (sent.length === 1) return Promise.resolve(Response.json({}, {status:409}))
        return new Promise((resolve,reject) => {
          window.finish = () => resolve(Response.json(note))
          init.signal.addEventListener('abort', () => { window.aborted = true; reject(init.signal.reason) })
        })
      }
    """)
    page.goto('http://127.0.0.1:5299/#local-files')
    upload = page.get_by_label('上传到知识库', exact=True)
    upload.click()
    page.get_by_role('button', name='上传', exact=True).click()
    page.wait_for_function('sent.length === 2')
    editor = page.locator('.cm-content')
    editor.click()
    page.keyboard.type('edited')
    expect(editor).to_contain_text('edited')
    note = page.evaluate('sent[1]')
    assert note['body'] == 'sample text' and note['title'] == 'sample (2)'
    assert note['visibility'] == 'private' and note['notebook'] == '收件箱'
    page.evaluate('finish()')
    expect(upload).to_be_enabled()
    page.evaluate("""() => {
      const timer = window.setTimeout
      window.setTimeout = (fn, ms, ...args) => timer(fn, ms === 45000 ? 300 : ms, ...args)
    }""")
    upload.click()
    page.get_by_role('button', name='上传', exact=True).click()
    page.wait_for_function('window.aborted === true')
    expect(upload).to_be_enabled()
    expect(editor).to_contain_text('edited')
    page.evaluate('''async () => {
      const { uploadPrivateCopy } = await import('/src/transfer.ts')
      let uploads = 0
      const host = window.chrome.webview
      host.postMessage = cmd => {
        if (!cmd.startsWith('local:asset:')) return
        const data = {type:'image/svg+xml',content:btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')}
        queueMicrotask(() => host.dispatchEvent(new MessageEvent('message',{data})))
      }
      window.fetch = async (url, init) => {
        if (init.body instanceof FormData) {
          uploads++
          return Response.json({url:'/media/' + init.body.get('file').name})
        }
        return Response.json(JSON.parse(init.body))
      }
      const body = '![](a.svg) ![](b.svg) ![](a.svg) ![](https://example.org/c.png)'
      const saved = await uploadPrivateCopy({title:'images',body,tags:[]})
      if (uploads !== 2 || saved.body !== body.replaceAll('](a.svg)', '](/media/a.svg)').replace('](b.svg)', '](/media/b.svg)'))
        throw Error('image copy failed')
    }''')
    browser.close()
