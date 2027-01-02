"""Time browser PDF export without native picker or disk latency. Requires PyMuPDF."""
import os
from playwright.sync_api import sync_playwright,expect
from interaction import NOTES,ORIGIN,respond
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='msedge')
    page=browser.new_page(service_workers='block')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*',respond)
    page.add_init_script("""window.showSaveFilePicker=async()=>({createWritable:async()=>new WritableStream({write(blob){window.bytes=blob;window.result=[performance.now()-window.t0,blob.size,blob.type]}})})""")
    body='\n\n'.join('## Section '+str(i)+'\n\n'+('笔记测试，设计与排版。'*30) for i in range(150))
    page.route('**/api/v1/notes/2*',lambda route:route.fulfill(json={**NOTES[1],'body':body}))
    page.goto(ORIGIN+'/notes/2')
    expect(page.locator('.cm-content')).to_be_visible()
    page.evaluate('window.t0=performance.now()')
    page.keyboard.press('Control+p')
    page.wait_for_function('window.result',timeout=60000)
    print('export ms, bytes, type', page.evaluate('window.result'),flush=True)
    import base64, pymupdf
    raw=bytearray()
    for start in range(0, page.evaluate('window.bytes.size'), 524288):
        raw.extend(base64.b64decode(page.evaluate('''async start=>{
            const chunk=new Uint8Array(await window.bytes.slice(start,start+524288).arrayBuffer())
            let result=""
            for(let i=0;i<chunk.length;i+=8192)result+=String.fromCharCode(...chunk.subarray(i,i+8192))
            return btoa(result)
        }''',start)))
    doc=pymupdf.open(stream=bytes(raw),filetype='pdf')
    print('pages, bookmarks',len(doc),len(doc.get_toc()),flush=True)
    for idx in [0,len(doc)//2,len(doc)-1]:
        assert len(doc[idx].get_images())>=1
        pixels=doc[idx].get_pixmap().samples
        assert len(pixels)-pixels.count(255) > 5000, 'Empty page'
        assert f'{idx+1} / {len(doc)}' in doc[idx].get_text()
        print('verified page',idx+1,flush=True)
    assert len(doc.get_toc()) == 150
    assert doc.get_toc()[-1][2] == len(doc)
    assert not errors, errors
    browser.close()
