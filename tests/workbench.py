"""Exercise the optional start page in a disposable local library after a web build."""
import os

from playwright.sync_api import expect, sync_playwright

from interaction import NOTES, ORIGIN, respond


def sidebar_geometry(page):
    return page.locator('.rail nav button').evaluate_all("""buttons => buttons.map(button => {
      const {x, y, width, height} = button.getBoundingClientRect()
      const {padding, gap, fontSize} = getComputedStyle(button)
      return [x, y, width, height, padding, gap, fontSize]
    })""")


def exercise_button_colors(page, board):
    def check(button, state):
        colors = button.evaluate("""async button => {
          await Promise.all(button.getAnimations().map(a => a.finished))
          const style = getComputedStyle(button)
          const icon = button.querySelector('svg')
          return [style.color, style.backgroundColor, icon && getComputedStyle(icon).stroke]
        }""")
        foreground, background, stroke = colors
        assert foreground == 'rgb(255, 255, 255)', (state, colors)
        assert stroke is None or stroke == foreground, (state, colors)
        assert background.startswith('rgb('), (state, colors)
        rgb = [int(v) / 255 for v in background[4:-1].split(',')]
        linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in rgb]
        luminance = sum(x * y for x, y in zip(linear, (.2126, .7152, .0722)))
        assert 1.05 / (luminance + .05) >= 4.5, (state, colors)
        return background

    capture = board.get_by_label('快速记录')
    capture.fill('按钮状态测试')
    theme = page.get_by_role('button', name='切换明暗', exact=True)
    for _ in range(2):
        for name in ('新建', '保存'):
            button = board.get_by_role('button', name=name, exact=True)
            expect(button).to_be_enabled()
            page.mouse.move(1, 1)
            normal = check(button, name)
            button.focus()
            check(button, name + ' focus')
            button.hover()
            hover = check(button, name + ' hover')
            page.mouse.down()
            try:
                pressed = check(button, name + ' active')
                assert len({normal, hover, pressed}) == 3
            finally:
                page.mouse.move(1, 1)
                page.mouse.up()
        theme.click()
    capture.fill('')
    capture.press('Escape')


def exercise_motion(page, board):
    capture = board.get_by_label('快速记录')
    tabs = board.locator('.wb-tabs')
    # Sample both directions at a fixed point, independent of rendering speed.
    page.emulate_media(reduced_motion='no-preference')
    heights = capture.evaluate("""async field => {
      const box = field.closest('.wb-quick')
      const read = () => box.getBoundingClientRect().height
      async function halfway() {
        const animations = box.getAnimations({subtree:true}).filter(a => a.transitionProperty === 'height')
        for (const a of animations) {
          a.pause()
          a.currentTime = a.effect.getTiming().duration / 2
        }
        const sample = read()
        for (const a of animations) a.finish()
        return sample
      }
      await Promise.all(box.getAnimations({subtree:true}).map(a => a.finished))
      const closed = read()
      field.focus()
      const opening = await halfway()
      const opened = read()
      field.blur()
      const closing = await halfway()
      return [closed, opening, opened, closing, read()]
    }""")
    start, opening, end, closing, final = heights
    assert start == final and start < opening < end and start < closing < end, heights
    capture.click()
    board.locator('.wb-quick').evaluate("""box => Promise.all(
        box.getAnimations({subtree:true}).map(a => a.finished))""")
    favorite = tabs.get_by_role('button', name='收藏', exact=True)
    favorite.click(delay=150)
    expect(favorite).to_have_attribute('aria-pressed', 'true')
    tabs.get_by_text('最近编辑', exact=True).click()
    page.emulate_media(reduced_motion='reduce')
    capture.focus()
    assert capture.evaluate("field => field.getAnimations().length") == 0
    capture.press('Escape')
    page.emulate_media(reduced_motion='no-preference')


def exercise_scroll(page):
    page.route('**/*', respond)
    notes = [dict(NOTES[0], id=i + 1, title=f'笔记 {i}') for i in range(32)]
    page.route('**/api/v1/notes', lambda r: r.fulfill(json=dict(notes=notes, total=len(notes))))
    page.route('**/api/v1/me', lambda r: r.fulfill(json=dict(
        owner=True, signedIn=True, notebooks=True, profile=dict(displayName='测试账号'))))
    page.goto(ORIGIN + '/workbench')
    expect(page.locator('.wb-user h1')).to_contain_text('测试账号')
    expect(page.locator('.wb-row')).to_have_count(len(notes))
    for width, height in [(1366, 768), (390, 844), (320, 568)]:
        page.set_viewport_size(dict(width=width, height=height))
        # Finish the responsive sidebar transition before isolating list movement.
        page.locator('.rail').evaluate('''async rail => {
            await new Promise(requestAnimationFrame)
            await Promise.all(rail.getAnimations().map(a => a.finished))
        }''')
        listing = page.locator('.wb-list')
        listing.evaluate('el => el.scrollTop = 0')
        fixed = [page.locator(s) for s in ('.wb-hero', '.wb-tabs', '.wb-head', '.wb-side')]
        before = [el.bounding_box() for el in fixed]
        listing.evaluate('el => el.scrollTop = el.scrollHeight')
        expect(page.locator('.wb-row').last).to_be_in_viewport()
        assert listing.evaluate('el => el.scrollTop > 0')
        after = [el.bounding_box() for el in fixed]
        assert before == after, (width,before,after)
        assert page.locator('.wb-scroll').evaluate(
            'el => el.clientHeight === el.scrollHeight && el.clientWidth === el.scrollWidth')
        if width < 740:
            page.locator('.wb-agenda').click()
            expect(page.get_by_label('添加待办')).to_be_in_viewport()
            page.locator('.wb-tabs button').first.click()
            expect(listing).to_be_visible()


def exercise(page):
    page.route('**/*', respond)
    root = ORIGIN + '/local'
    page.goto(root)
    board = page.locator('.wb')
    expect(page.locator('.identity-tools [aria-label="工作台"]')).to_be_visible()
    page.locator('.identity-tools [aria-label="工作台"]').click()
    options = board.get_by_role('button', name='工作台选项')
    home = board.get_by_role('switch', name='设为首页')
    options.click()
    home.click()
    page.goto(root)
    options.click()
    expect(home).to_be_checked()
    compact = board.get_by_role('switch', name='紧凑列表')
    compact.click()
    expect(board).to_have_attribute('data-compact', 'true')
    compact.click()
    page.keyboard.press('Escape')
    expect(home).not_to_be_visible()
    exercise_button_colors(page, board)
    exercise_motion(page, board)
    task = board.get_by_label('添加待办')
    task.fill('整理实验数据')
    task.press('Enter')
    board.get_by_role('checkbox').click()
    expect(board.get_by_label('完成 1/1')).to_be_visible()
    board.locator('.wb-week button[aria-pressed=false]').first.click()
    expect(board.get_by_role('checkbox')).to_have_count(0)
    task.fill('另一天的安排')
    task.press('Enter')
    expect(board.get_by_text('另一天的安排')).to_be_visible()
    board.get_by_role('button', name='今天', exact=True).click()
    expect(board.get_by_label('完成 1/1')).to_be_visible()
    task.fill('今天的草稿')
    calendar = board.get_by_role('dialog', name='待办日历')
    trigger = board.get_by_role('button', name='展开日历')
    trigger.click()
    calendar.get_by_label('年份').fill('2024')
    calendar.get_by_label('月份').select_option('02')
    calendar.get_by_role('button', name='2024-02-29').click()
    expect(task).to_have_value('')
    task.fill('闰日记录')
    task.press('Enter')
    expect(board.get_by_text('闰日记录')).to_be_visible()
    trigger.click()
    calendar.get_by_text('回到今天').click()
    expect(task).to_have_value('今天的草稿')
    task.fill('')
    capture = board.get_by_label('快速记录')
    capture.fill('我的速记')
    original = sidebar_geometry(page)
    page.locator('nav').get_by_role('button', name='最近编辑', exact=True).click()
    expect(page.locator('.index-page')).to_be_visible()
    assert original == sidebar_geometry(page)
    page.locator('nav').get_by_text('工作台', exact=True).click()
    expect(capture).to_have_value('我的速记')
    capture.evaluate("""el => {
      const data = new DataTransfer()
      const png = document.createElement('canvas').toDataURL().split(',')[1]
      const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0))
      data.items.add(new File([bytes], 'image.png', {type:'image/png'}))
      el.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true}))
    }""")
    expect(board.get_by_text('image.png')).to_be_visible()
    capture.press('Control+s')
    row = board.locator('.wb-row').filter(has_text='我的速记')
    expect(row).to_contain_text('收件箱')
    tabs = board.locator('.wb-tabs')
    tabs.get_by_text('收藏', exact=True).click()
    expect(row).to_have_count(0)
    tabs.get_by_text('收件箱', exact=True).click()
    expect(row).to_be_visible()
    page.reload()
    expect(board.get_by_label('完成 1/1')).to_be_visible()
    page.set_viewport_size({'width': 390, 'height': 844})
    expect(row).to_be_visible()
    assert page.locator('.wb-scroll').evaluate('el => el.scrollWidth <= el.clientWidth')
    row.click()
    page.wait_for_url('**/local/notes/*')
    page.reload()
    expect(page.get_by_label('文件名', exact=True)).to_have_value('我的速记')
    page.goto(root)
    options.click()
    home.click()
    page.goto(root)
    expect(page.get_by_label('文件名', exact=True)).to_have_value('我的速记')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.getenv('NOTES_BROWSER', 'msedge'))
        exercise(browser.new_page(service_workers='block'))
        exercise_scroll(browser.new_page(service_workers='block'))
        browser.close()
    print('PASS: workbench, startup, tasks, capture, responsive layout and note URLs')
