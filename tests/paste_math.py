"""Paste AI chat HTML into the built editor on a mocked origin."""
import os
from playwright.sync_api import expect, sync_playwright
from interaction import NOTES, ORIGIN, respond


def exercise(page):
    page.route('**/*', respond)
    page.route('**/api/v1/notes/2*', lambda route: route.fulfill(json={**NOTES[1], 'body': 'start'}))
    page.goto(ORIGIN + '/notes/2')
    content = page.locator('.cm-content')
    expect(content).to_be_visible()
    toggle = page.get_by_label('切换源码模式', exact=True)
    toggle.click()
    content.click()
    page.keyboard.press('Control+a')
    content.evaluate("""(el, html) => {
        const data = new DataTransfer()
        data.setData('text/plain', 'flattened')
        data.setData('text/html', html)
        el.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}))
    }""", r"""
    <h2>1. DeepSeek</h2>
    <p><math><mover accent="true"><mi>z</mi><mo stretchy="true">‾</mo></mover></math>
    and <math><msup><mi>y</mi><mrow><mo>′</mo><mo>′</mo></mrow></msup></math></p>
    <p>Inline <span class="katex"><math><semantics><mi>x</mi>
    <annotation encoding="application/x-tex">x_i^2+\sqrt{y}</annotation></semantics></math>
    <span>duplicate</span></span> and <math><mfrac><mn>1</mn><mn>2</mn></mfrac></math></p>
    <span class="katex-display"><span class="katex"><math><annotation encoding="application/x-tex">\frac{a_1}{b_2}</annotation></math></span></span>
    <p>Chat <span data-math-source="c_1" data-math-display="false">\(c_1\)</span>
    <span class="qwen-markdown-latex">Θ(n2)</span></p>
    <div><span data-math-source="\boxed{x_2}" data-math-display="true">\[\boxed{x_2}\]</span></div>
    <p>平均时间是 \(\Theta(f(n))\)，下界是 \(\Omega(f(n))\)。</p>
    \[T_{\text{avg}}(n)=\frac{\sum T_{\text{case}}(n)}{\text{输入数量}}\]
    <div class="katex-display"><span class="katex"><span class="katex-html">T<span class="msupsub"><span class="vlist-t vlist-t2"><span class="vlist"><span><span class="text">avg</span></span></span></span></span>≥n<span class="msupsub"><span class="vlist-t"><span class="vlist"><span>2</span></span></span></span></span></span></div>
    <p>Word <!--[if gte msEquation 12]><m:oMath><m:sSup><m:e><i><m:r>n</m:r></i></m:e>
    <m:sup><m:r>2</m:r></m:sup></m:sSup></m:oMath><![endif]--><![if !msEquation]><span><img src="fallback.png"></span><![endif]></p>
    <!--[if gte msEquation 12]><m:oMathPara>
    <m:oMath><m:m><m:mr><m:e>1</m:e><m:e>2</m:e></m:mr><m:mr><m:e>3</m:e><m:e>4</m:e></m:mr></m:m></m:oMath>
    <br><m:oMath><m:r><m:rPr><m:scr m:val="double-struck"/></m:rPr>∈R</m:r></m:oMath>
    </m:oMathPara><![endif]--><![if !msEquation]><span><img src="a.png"></span><br>
    <span><img src="b.png"></span><![endif]>
    <p>End <code>\(x\)</code></p>""")
    lines = content.locator('.cm-line').all_text_contents()
    assert lines == ['## 1. DeepSeek', '', r'$\overline{z}$ and $y^{\prime \prime}$', '',
                     r'Inline $x_i^2+\sqrt{y}$ and $\frac{1}{2}$', '', '$$', r'\frac{a_1}{b_2}', '$$', '',
                     'Chat $c_1$ $Θ(n2)$', '', '$$', r'\boxed{x_2}', '$$', '',
                     r'平均时间是 $\Theta(f(n))$，下界是 $\Omega(f(n))$。', '', '$$',
                     r'T_{\text{avg}}(n)=\frac{\sum T_{\text{case}}(n)}{\text{输入数量}}',
                     '$$', '', '$$', r'T_{\text{avg}}\geq n^{2}', '$$', '', 'Word ${n}^{2}$', '',
                     '$$', r'\begin{matrix}1 & 2 \\ 3 & 4\end{matrix}', '$$', '',
                     '$$', r'\in \mathbb{R}', '$$', '', r'End `\(x\)`'], lines
    toggle.click()
    expect(content.locator('.katex')).to_have_count(15)
    expect(content.locator('.katex-error')).to_have_count(0)
    expect(content.locator('.katex-display')).to_have_count(6)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get('NOTES_BROWSER', 'msedge'))
        exercise(browser.new_page(service_workers='block'))
        browser.close()
    print('PASS: formula paste and rendering')
