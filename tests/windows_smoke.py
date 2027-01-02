"""Run the real application host with a temporary WebView2 profile and no visible window."""
import sys, os, shutil, subprocess, tempfile, time, json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
bundle = Path(sys.argv[1]).resolve()
csc = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
    work=Path(folder)
    shutil.copytree(bundle,work,dirs_exist_ok=True)
    code = (root/'native/windows/Shanhe.cs').read_text('utf8')
    code = code.replace('ShanheNotes.LibraryWindow.v1', 'ShanheNotes.Test.' + work.name)
    code = code.replace('Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)', 'AppDomain.CurrentDomain.BaseDirectory')
    # Keep the main window invisible while exercising the real WebView2 host.
    code = code.replace('Opacity = 1;', 'Opacity = 0; revealed = true;')
    code = code.replace('Load += Initialize;', 'ShowInTaskbar=false; Load += Initialize;')
    code = code.replace('    [STAThread]', """
    static Stopwatch elapsed = Stopwatch.StartNew();
    static Shanhe() {}
    static long webStart, webReady, painted;
    static bool revealed;
    [STAThread]""")
    code = code.replace('environment = CreateEnvironment();', 'webStart = elapsed.ElapsedMilliseconds; environment = CreateEnvironment();')
    code = code.replace('var view = browser.CoreWebView2;', 'webReady = elapsed.ElapsedMilliseconds; var view = browser.CoreWebView2;')
    code = code.replace('if (cmd == "painted") {', 'if (cmd == "painted") { painted = elapsed.ElapsedMilliseconds;')
    navigation = 'view.Navigate(Origin + "/index.html" + (localMode ? "#local-files" : libraryWindow ? "#library" : ""));'
    assert navigation in code, 'Update the smoke test navigation hook'
    code = code.replace(navigation, navigation + '''
            if (libraryWindow) {
                for (int i = 0; i < 50; i++) {
                    await System.Threading.Tasks.Task.Delay(200);
                    if (await view.ExecuteScriptAsync("!!document.querySelector('[aria-label=一次性授权码]')") == "true") {
                        WindowState = FormWindowState.Minimized;
                        File.WriteAllText("library.txt", "connected-panel");
                        for (int j = 0; j < 50 && IsIconic(Handle); j++)
                            await System.Threading.Tasks.Task.Delay(100);
                        if (!IsIconic(Handle)) File.WriteAllText("restored-library.txt", "ok");
                        break;
                    }
                }
                Close();
                return;
            }
            await System.Threading.Tasks.Task.Delay(5700);
            await view.ExecuteScriptAsync("document.querySelector('.pagebar [aria-label=打开知识库]').click()");
            for (int i = 0; i < 65 && !File.Exists("library.txt"); i++)
                await System.Threading.Tasks.Task.Delay(200);
            await view.ExecuteScriptAsync("document.querySelector('.pagebar [aria-label=打开知识库]').click()");
            await view.ExecuteScriptAsync("indexedDB.open('shanhe-local-library').onsuccess=e=>{let st=e.target.result.transaction('media').objectStore('media');st.count().onsuccess=x=>window.count=x.target.result;};document.querySelectorAll('.typeset img').forEach(i=>{i.loading='eager';i.decode()})");
            await System.Threading.Tasks.Task.Delay(1000);
            File.WriteAllText("timing.json", new JavaScriptSerializer().Serialize(new long[]{ webStart, webReady, painted, revealed ? 1 : 0 }));
            string smokeResult = await view.ExecuteScriptAsync(@"[document.title,document.querySelectorAll('.outline-jump').length,document.querySelector('.typeset img')?.naturalWidth,document.querySelector('[aria-label=保存笔记]')?.innerText,document.querySelector('.warning')?.innerText,window.count]");
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "result.json"), smokeResult);
            var initialBounds = Bounds;
            var workArea = Screen.FromHandle(Handle).WorkingArea;
            File.WriteAllText("bounds.json", new JavaScriptSerializer().Serialize(new Rectangle[]{ workArea, initialBounds }));
            await view.ExecuteScriptAsync("document.querySelector('.window-controls button:nth-child(2)').click()");
            await System.Threading.Tasks.Task.Delay(400);
            File.WriteAllText("maximized.json", new JavaScriptSerializer().Serialize(new Rectangle[]{
                Screen.FromHandle(Handle).WorkingArea, Bounds, RectangleToScreen(ClientRectangle),
                browser.RectangleToScreen(browser.ClientRectangle)
            }));
            File.WriteAllText("window.txt", WindowState.ToString() + " " + ClientSize + " " + Screen.FromHandle(Handle).WorkingArea.Size);
            await view.ExecuteScriptAsync("document.querySelector('.window-controls button:nth-child(2)').click()");
            await System.Threading.Tasks.Task.Delay(400);
            File.AppendAllText("window.txt", " " + WindowState);
            File.WriteAllText("restore.json", new JavaScriptSerializer().Serialize(Bounds));
            await view.ExecuteScriptAsync("document.querySelector('.window-controls button:first-child').click()");
            await System.Threading.Tasks.Task.Delay(400);
            File.AppendAllText("window.txt", " " + WindowState);
            WindowState = FormWindowState.Normal;
            await view.ExecuteScriptAsync("document.querySelector('.window-controls button:last-child').click()");
    ''')
    code = code.replace('MessageBox.Show("无法启动山河笔记。请检查 WebView2 运行时和程序目录。\\n" + ex.Message);','Console.WriteLine(ex); Environment.Exit(1);')
    code = code.replace('MessageBox.Show("无法导入文件。\\n"+ex.Message,"山河笔记");','Console.WriteLine(ex); Environment.Exit(1);')
    if sys.argv[2:] == ['--svg']:
        # Operate only on throwaway documents inside the isolated smoke host.
        code = code.replace('File.WriteAllText("bounds.json",', r'''
            var sampleDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "smoke-files");
            Directory.CreateDirectory(sampleDir);
            var firstFile = Path.Combine(sampleDir, "first.md");
            var secondFile = Path.Combine(sampleDir, "second.md");
            File.WriteAllText(firstFile, "old");
            File.WriteAllText(secondFile, "base");
            ScanFolder(sampleDir, firstFile);
            LocalCommand("select:" + siblings.IndexOf(firstFile));
            LocalCommand("peer:" + siblings.IndexOf(secondFile));
            LocalCommand("side:" + siblings.IndexOf(secondFile) + ":other:line");
            if (File.ReadAllText(secondFile) != "other:line" || currentFile != firstFile)
                throw new IOException("Side pane overwrote the active file.");
            LocalCommand("save:new");
            if (File.ReadAllText(firstFile) != "new") throw new IOException("Save failed.");
            ChangeDocument("undo-save");
            if (File.ReadAllText(firstFile) != "old") throw new IOException("Undo failed.");
            LocalCommand("select:" + siblings.IndexOf(firstFile));
            ChangeDocument("trash-file");
            if (File.Exists(firstFile)) throw new IOException("Trash failed.");
            recycled.Clear();
            ScanFolder(sampleDir, null);
            ChangeDocument("restore-file");
            if (File.ReadAllText(firstFile) != "old") throw new IOException("Restore failed.");
            File.WriteAllText("native-actions.txt", "ok");
            File.WriteAllText("bounds.json",''')
    (work/'Smoke.cs').write_text(code,encoding='utf8')
    subprocess.run([csc,'/nologo','/target:exe','/platform:x64','/codepage:65001','/out:Smoke.exe',
        '/reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll',
        '/reference:Microsoft.Web.WebView2.Core.dll','/reference:Microsoft.Web.WebView2.WinForms.dll','Smoke.cs'],cwd=work,check=True)
    try:
        args = sys.argv[2:]
        if args == ['--svg']:
            doc = work/'diagram.md'
            doc.write_text('# Diagram\n\n## SVG\n\n![example](chart.svg)', encoding='utf8')
            shutil.copyfile(root/'public/brand.svg', work/'chart.svg')
            args = [doc]
        subprocess.run([work/'Smoke.exe',*args],cwd=work,timeout=30,check=True)
        if sys.argv[2:] == ['--svg']:
            assert (work/'native-actions.txt').is_file(), 'The local file operation check did not run'
            print('PASS: native compare, save, undo, delete and restore')
        assert (work/'library.txt').exists(), 'Library window did not show connection panel'
        assert (work/'restored-library.txt').exists(), 'Second click did not restore the original library'
        info = json.loads((work/'result.json').read_text('utf8'))
        timing = json.loads((work/'timing.json').read_text('utf8'))
        print('WebView start / WebView ready / workspace commit (ms), revealed:',timing)
        assert 0 < timing[0] <= timing[1] <= timing[2] and timing[3] == 1
        # A stalled reputation check on the virtual host used to add ~2 seconds here.
        assert timing[2] - timing[1] < 1500, 'Workspace painted too late after WebView was ready'
        area, bounds = json.loads((work/'bounds.json').read_text())
        restored = json.loads((work/'restore.json').read_text())
        print('Work area and initial/restore bounds:', area['Size'], bounds['Size'], restored['Size'])
        desktop, outer, client, web = json.loads((work/'maximized.json').read_text())
        print('Maximized desktop / outer / client / WebView:',
              [tuple(rect[k] for k in ('X', 'Y', 'Width', 'Height')) for rect in (desktop, outer, client, web)])
        assert desktop == outer == client == web, 'Window extends outside the desktop work area'
        assert restored == bounds
        for size, origin, minimum in [('Width','X',640), ('Height','Y',440)]:
            assert abs(bounds[size] - max(minimum, area[size]*.94)) <= 1
            assert abs(bounds[origin] - area[origin] - (area[size]-bounds[size])/2) <= 1
        status = (work/'window.txt').read_text()
        print(status)
        assert status.startswith('Maximized ') and status.endswith(' Normal Minimized')
        print(info)
        expected = '已保存到原文件' if args else '已存本机'
        assert info[1]>0 and info[2] and info[2]>0 and info[3]==expected and not info[4]
    finally:
        time.sleep(2)
