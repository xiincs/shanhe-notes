"""Browser regression coverage using a temporary, isolated IndexedDB library."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import ORIGIN, respond


def exercise(page):
    page.route('**/*', respond)
    page.goto(ORIGIN + '/local',wait_until='domcontentloaded',timeout=20000)
    expect(page.locator('.cm-content')).to_be_visible()
    page.evaluate("""async () => {
      const name=(await indexedDB.databases()).find(d => d.name.includes('local')).name
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(name)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      const tx = db.transaction('notes','readwrite')
      const store = tx.objectStore('notes')
      const req = store.getAll()
      req.onsuccess = () => {
        const seed = req.result[0]
        for(const id of [101,102,103]) {
          const title = 'Compare ' + id
          store.add({...seed,id,title,titleKey:title.toLowerCase(),notebook:'Test',body:'Source ' + id,pinned:false})
        }
      }
      await new Promise((resolve,reject) => {tx.oncomplete=resolve;tx.onerror=reject})
      db.close()
    }""")
    page.reload()
    expect(page.locator('.cm-content')).to_be_visible()
    page.locator('.identity button').first.click()
    expect(page.locator('.wb')).to_be_visible()
    page.locator('.wb-row').filter(has_text='Compare 101').first.click()
    expect(page.locator('.cm-content')).to_contain_text('Source 101')
    page.locator('[aria-label="对照阅读"]').first.click()
    pane = page.locator('.reference').first
    pane.locator('select').select_option('102')
    pane.get_by_role('button',name='编辑',exact=True).click()
    pane.locator('textarea').fill('Edited **side**')
    pane.get_by_role('button',name='保存',exact=True).click()
    expect(pane.locator('strong')).to_have_text('side')
    pane.locator('button[title="增加一栏"]').click()
    expect(page.locator('.reference')).to_have_count(2)
    page.locator('.reference').last.locator('select').select_option('103')
    pane.locator('[draggable=true]').drag_to(page.locator('.reference').last.locator('header'))
    expect(pane.locator('select')).to_have_value('103')
    wheel = page.locator('.manuscript').evaluate("""el => {
        const scroll = (x,y) => !el.dispatchEvent(new WheelEvent('wheel',{deltaX:x,deltaY:y,cancelable:true,bubbles:true}))
        return [scroll(90,2),scroll(2,90)]
    }""")
    assert wheel == [True,False]
    page.get_by_label('关闭对照').last.click()
    page.get_by_label('关闭对照').first.click()
    page.locator('.rail').get_by_text('文件',exact=True).first.click()
    row=page.locator('.note-row[data-note-id="101"]')
    expect(row).to_be_visible()
    page.get_by_text('隐藏当前',exact=True).click()
    expect(row).to_have_count(0)
    page.get_by_text('显示隐藏项',exact=False).click()
    expect(row).to_be_visible()
    page.get_by_text('取消隐藏',exact=True).first.click()
    row.click(button='right')
    page.get_by_role('menuitem', name='重命名').click()
    page.locator('.tree-dialog input').fill('New name')
    page.locator('.tree-dialog .primary').click()
    expect(row).to_contain_text('New name')
    page.get_by_text('撤销操作', exact=True).click()
    expect(row).to_contain_text('Compare 101')
    row.click(button='right')
    page.get_by_role('menuitem',name='删除笔记').click()
    page.get_by_role('dialog').get_by_role('button',name='删除',exact=True).click()
    expect(row).to_have_count(0)
    page.reload()
    if not page.locator('.file-actions').is_visible():
        page.locator('.rail').get_by_text('文件', exact=True).first.click()
    page.get_by_role('button', name='恢复最近删除',exact=True).click()
    expect(page.locator('.note-row').filter(has_text='Compare 101')).to_have_count(1)
    print('PASS: compare edit, reorder, trackpad, hide, rename, undo, recycle and restore after reload')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=os.getenv('NOTES_BROWSER','msedge'))
        page=browser.new_page(service_workers='block',viewport={'width':1500,'height':880})
        page.set_default_timeout(5000)
        exercise(page)
        browser.close()
