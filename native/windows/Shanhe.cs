using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Shanhe : Form
{
    const string Origin = "https://shanhe.local";
    readonly Timer watchdog = new Timer { Interval = 15000 };
    readonly WebView2 browser;
    readonly System.Threading.Tasks.Task<CoreWebView2Environment> environment;
    string initial;
    readonly string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ShanheNotes", "WebView2");

    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool library = args.Length == 1 && args[0] == "--library";
        if (!library) {
            Application.Run(new Shanhe(args.Length == 1 ? args[0] : null, false));
            return;
        }
        // Serialize discovery and registration when several editors launch at once.
        Shanhe window;
        using (var gate = new System.Threading.Mutex(false, LibraryKey)) {
            try { gate.WaitOne(); } catch (System.Threading.AbandonedMutexException) {}
            try {
                if (ActivateLibrary()) return;
                window = new Shanhe(null, true);
                SetProp(window.Handle, LibraryKey, new IntPtr(1));
            } finally { gate.ReleaseMutex(); }
        }
        Application.Run(window);
    }

    const string LibraryKey = "ShanheNotes.LibraryWindow.v1";
    delegate bool EnumCallback(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SetProp(IntPtr hwnd, string key, IntPtr value);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetProp(IntPtr hwnd, string key);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr RemoveProp(IntPtr hwnd, string key);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);

    static bool ActivateLibrary() {
        IntPtr target = IntPtr.Zero;
        EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
            if (GetProp(hwnd, LibraryKey) == IntPtr.Zero) return true;
            target = hwnd;
            return false;
        }, IntPtr.Zero);
        if (target == IntPtr.Zero) return false;
        if (IsIconic(target)) ShowWindow(target, SW_RESTORE);
        SetForegroundWindow(target);
        return true;
    }

    readonly bool libraryWindow;
    Shanhe(string file, bool library) {
        libraryWindow = library;
        // Start the runtime while WinForms builds the window and browser control.
        environment = CreateEnvironment();
        browser = new WebView2 { Dock = DockStyle.Fill };
        initial = file;
        localMode = file != null && (IsMarkdown(file) || Directory.Exists(file));
        FormBorderStyle = FormBorderStyle.None;
        MinimumSize = new Size(640, 440);
        BackColor = Color.FromArgb(210, 217, 227);
        Padding = new Padding(1);
        bool wasMaximized = false;
        Resize += delegate {
            if (WindowState == FormWindowState.Minimized) return;
            bool maximized = WindowState == FormWindowState.Maximized;
            if (wasMaximized == maximized) return;
            wasMaximized = maximized;
            Padding = new Padding(maximized ? 0 : 1);
            if (!browser.IsDisposed && browser.CoreWebView2 != null)
                browser.CoreWebView2.PostWebMessageAsJson(maximized ? "{\"maximized\":true}" : "{\"maximized\":false}");
        };
        Opacity = 0;

        watchdog.Tick += delegate {
            Reveal();
            MessageBox.Show(this, "启动超时，请检查 WebView2 和程序文件。", "山河笔记");
        };
        FormClosed += delegate { RemoveProp(Handle, LibraryKey); watchdog.Dispose(); };
        Text = "山河笔记";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        // Use the launch monitor's work area, including its taskbar offset.
        StartPosition = FormStartPosition.Manual;
        var work = Screen.FromPoint(Cursor.Position).WorkingArea;
        var width = Math.Min(work.Width, Math.Max(MinimumSize.Width, (int)Math.Round(work.Width * .94)));
        var height = Math.Min(work.Height, Math.Max(MinimumSize.Height, (int)Math.Round(work.Height * .94)));
        Bounds = new Rectangle(work.Left + (work.Width - width) / 2,
                               work.Top + (work.Height - height) / 2, width, height);
        Controls.Add(browser);
        Load += Initialize;
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (!closeApproved && browser.CoreWebView2 != null && (localMode ? localDirty : Text.StartsWith("● "))) {
                e.Cancel = true;
                browser.CoreWebView2.PostWebMessageAsJson("{\"requestClose\":true}");
            }
        };
    }

    // Keep native sizing and snap styles while drawing the whole client area ourselves.


    [StructLayout(LayoutKind.Sequential)]
    struct Margins {
        public int Left, Right, Top, Bottom;
    }

    [DllImport("dwmapi.dll")]
    static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref Margins margins);

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    const int SW_MAXIMIZE = 3, SW_RESTORE = 9;
    void ToggleMaximize() {
        SuspendLayout();
        try {
            ShowWindow(Handle, IsZoomed(Handle) ? SW_RESTORE : SW_MAXIMIZE);
        } finally {
            ResumeLayout(true);
        }
    }

    void ApplyWindowFrame() {
        // Keep the custom title bar while letting DWM draw the shadow.
        // Avoid stretching a stale WebView surface during the shell animation.
        const int DWMWA_TRANSITIONS_FORCEDISABLED = 3;
        int disabled = 1;
        DwmSetWindowAttribute(Handle, DWMWA_TRANSITIONS_FORCEDISABLED, ref disabled, sizeof(int));
        var margins = new Margins { Top = 1 };
        DwmExtendFrameIntoClientArea(Handle, ref margins);
        const int DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2;
        int preference = DWMWCP_ROUND;
        DwmSetWindowAttribute(Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref preference, sizeof(int));
    }

    protected override CreateParams CreateParams {
        get {
            var cp = base.CreateParams;
            cp.Style |= 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000;
            return cp;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MinMaxInfo {
        public Point Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize;
    }

    Rectangle normalBounds;
    bool awaitingRestore;

    protected override void WndProc(ref Message m) {
        const int WM_GETMINMAXINFO = 0x24, WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84;
        const int WM_DWMCOMPOSITIONCHANGED = 0x31E;
        if (m.Msg == WM_DWMCOMPOSITIONCHANGED) {
            base.WndProc(ref m);
            ApplyWindowFrame();
            return;
        }
        if (m.Msg == WM_GETMINMAXINFO) {
            // A borderless form otherwise maximizes over the taskbar. Constrain
            // the outer window, keeping native minimum and tracking sizes.
            base.WndProc(ref m);
            var monitor = Screen.FromHandle(m.HWnd);
            var work = monitor.WorkingArea;
            var info = (MinMaxInfo)Marshal.PtrToStructure(m.LParam, typeof(MinMaxInfo));
            info.MaxPosition = new Point(work.Left - monitor.Bounds.Left, work.Top - monitor.Bounds.Top);
            info.MaxSize = new Point(work.Width, work.Height);
            Marshal.StructureToPtr(info, m.LParam, false);
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == WM_NCCALCSIZE) {
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal) {
            var p = PointToClient(new Point(m.LParam.ToInt32()));
            int x = p.X < 1 ? -1 : p.X >= ClientSize.Width-1 ? 1 : 0;
            int y = p.Y < 1 ? -1 : p.Y >= ClientSize.Height-1 ? 1 : 0;
            if (x!=0 || y!=0) {
                m.Result = (IntPtr)(y<0 ? (x==0 ? 12 : x<0 ? 13 : 14)
                    : y>0 ? (x==0 ? 15 : x<0 ? 16 : 17) : x<0 ? 10 : 11);
                return;
            }
        }
        const int WM_WINDOWPOSCHANGED = 0x47, WM_SIZE = 5;
        if (m.Msg == WM_SIZE && m.WParam != IntPtr.Zero)
            awaitingRestore = !normalBounds.IsEmpty;
        if (m.Msg == WM_WINDOWPOSCHANGED && awaitingRestore && !IsZoomed(m.HWnd) && !IsIconic(m.HWnd)) {
            // Finish frame correction before laying out the docked WebView.
            var saved = normalBounds;
            awaitingRestore = false;
            SuspendLayout();
            try {
                base.WndProc(ref m);
                if (Bounds != saved && Screen.FromRectangle(saved).WorkingArea.IntersectsWith(saved))
                    Bounds = saved;
            } finally {
                ResumeLayout(true);
            }
            return;
        }
        base.WndProc(ref m);
        if (m.Msg == WM_WINDOWPOSCHANGED && !awaitingRestore &&
            WindowState == FormWindowState.Normal && !IsZoomed(m.HWnd) && !IsIconic(m.HWnd))
            normalBounds = Bounds;
    }

    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr window);

    [DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr window, int command);

    [DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr window);

    void Reveal() {
        if (IsDisposed || !watchdog.Enabled) return;
        watchdog.Stop();
        Opacity = 1;
        ApplyWindowFrame();
        Activate();
        browser.Focus();
    }

    async System.Threading.Tasks.Task<CoreWebView2Environment> CreateEnvironment() {
        return await CoreWebView2Environment.CreateAsync(null, home);
    }

    async void Initialize(object sender, EventArgs args) {
        try {
            watchdog.Start();
            var env = await environment;
            if (IsDisposed) return;
            await browser.EnsureCoreWebView2Async(env);
            var view = browser.CoreWebView2;
            var site = Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"web");
            view.SetVirtualHostNameToFolderMapping("shanhe.local", site, CoreWebView2HostResourceAccessKind.DenyCors);
            view.Settings.AreDevToolsEnabled = false;
            view.Settings.AreDefaultContextMenusEnabled = false;
            view.Settings.IsNonClientRegionSupportEnabled = true;
            view.Settings.IsStatusBarEnabled = false;
            view.Settings.IsSwipeNavigationEnabled = false;
            // The WebView only shows bundled files; the online reputation check
            // just stalls the first navigation to the virtual host for ~2 seconds.
            try { view.Settings.IsReputationCheckingRequired = false; } catch { }
            view.DocumentTitleChanged += delegate { Text = view.DocumentTitle; };
            view.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!e.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) {
                    e.Cancel = true;
                    External(e.Uri);
                }
            };
            view.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled = true;
                if (e.IsUserInitiated) External(e.Uri);
            };
            view.AddWebResourceRequestedFilter("https://wechat.shanhe.invalid/*", CoreWebView2WebResourceContext.All);
            view.WebResourceRequested += async delegate(object senderImage, CoreWebView2WebResourceRequestedEventArgs e) {
                const string prefix = "https://wechat.shanhe.invalid/image?url=";
                if (e.Request.Method != "GET" || !e.Request.Uri.StartsWith(prefix, StringComparison.Ordinal)) return;
                var deferred = e.GetDeferral();
                try {
                    var url = Uri.UnescapeDataString(e.Request.Uri.Substring(prefix.Length));
                    var result = await System.Threading.Tasks.Task.Run(() => DownloadWechat(url));
                    e.Response = env.CreateWebResourceResponse(result.Item2, 200, "OK",
                        "Content-Type: " + result.Item1 + "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: " + Origin + "\r\nX-Content-Type-Options: nosniff");
                } catch {
                    e.Response = env.CreateWebResourceResponse(null, 502, "Download failed", "Cache-Control: no-store");
                } finally { deferred.Complete(); }
            };
            if (localMode) {
                view.AddWebResourceRequestedFilter("https://images.shanhe.invalid/*", CoreWebView2WebResourceContext.Image);
                view.WebResourceRequested += delegate(object imageSender, CoreWebView2WebResourceRequestedEventArgs request) {
                    if (request.ResourceContext != CoreWebView2WebResourceContext.Image) return;
                    string mime;
                    var stream = OpenDocumentImage(new Uri(request.Request.Uri), out mime);
                    request.Response = stream == null
                        ? env.CreateWebResourceResponse(null, 404, "Not Found", "Cache-Control: no-store")
                        : env.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: " + mime + "\r\nCache-Control: no-store");
                };
            }
            view.WebResourceRequested += delegate(object s, CoreWebView2WebResourceRequestedEventArgs e) {
                var uri = new Uri(e.Request.Uri);
                if(uri.Host != "shanhe.local" || e.ResourceContext != CoreWebView2WebResourceContext.Document) return;
                // A reload on any internal history entry must restart the bundled app.
                e.Response = env.CreateWebResourceResponse(File.OpenRead(Path.Combine(site,"index.html")),200,"OK","Content-Type: text/html; charset=utf-8");
            };
            view.AddWebResourceRequestedFilter(Origin+"/*",CoreWebView2WebResourceContext.Document);
            view.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs e) {
                if (!e.Source.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) return;
                var cmd = e.TryGetWebMessageAsString();
                if (cmd == "close-approved") {
                    BeginInvoke(new Action(delegate { closeApproved = true; Close(); }));
                    return;
                }
                if (localMode && cmd.StartsWith("local:")) {
                    LocalCommand(cmd.Substring(6));
                    return;
                }
                if (localMode && cmd == "ready") return;
                if (cmd == "library-active" || cmd == "library-inactive") {
                    if (cmd == "library-active") SetProp(Handle, LibraryKey, new IntPtr(1));
                    else RemoveProp(Handle, LibraryKey);
                    return;
                }
                if (cmd == "library") {
                    if (ActivateLibrary()) return;
                    try {
                        Process.Start(new ProcessStartInfo(Application.ExecutablePath, "--library") { UseShellExecute = false });
                    } catch (Exception ex) { MessageBox.Show(this, "无法打开知识库：" + ex.Message); }
                    return;
                }
                if (cmd.StartsWith("pdf:")) {
                    BeginInvoke(new Action(async () => {
                        try {
                            using (var dialog = new SaveFileDialog { Filter = "PDF (*.pdf)|*.pdf", FileName = Path.GetFileName(cmd.Substring(4)), DefaultExt = "pdf" }) {
                                if (dialog.ShowDialog(this) == DialogResult.OK)
                                    await ExportPdf(view, dialog.FileName);
                            }
                        } catch (Exception ex) { MessageBox.Show(this, ex.Message); }
                        if (!IsDisposed) await view.ExecuteScriptAsync("window.dispatchEvent(new Event('afterprint'))");
                    }));
                } else if (cmd == "painted") {
                    BeginInvoke(new Action(Reveal));
                } else if (cmd == "ready" && initial != null) {
                    var path = initial; initial = null; SendFiles(new[]{ path });
                } else if (cmd == "minimize") {
                    WindowState = FormWindowState.Minimized;
                } else if (cmd == "maximize") {
                    ToggleMaximize();
                } else if (cmd == "close") {
                    BeginInvoke(new Action(Close));
                } else if (cmd == "day" || cmd == "night") {
                    BackColor = cmd == "day" ? Color.FromArgb(246,248,251) : Color.FromArgb(28,34,44);
                    view.PostWebMessageAsJson(WindowState == FormWindowState.Maximized ? "{\"maximized\":true}" : "{\"maximized\":false}");
                } else if(cmd == "open") {
                    BeginInvoke(new Action(Pick));
                }
            };
            view.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs e) {
                if (!e.IsSuccess && watchdog.Enabled) {
                    Reveal();
                    MessageBox.Show(this, "无法打开笔记界面：" + e.WebErrorStatus);
                }
            };
            view.Navigate(Origin + "/index.html" + (localMode ? "#local-files" : libraryWindow ? "#library" : ""));
        } catch(Exception ex) {
            if (IsDisposed) return;
            Reveal();
            MessageBox.Show("无法启动山河笔记。请检查 WebView2 运行时和程序目录。\n" + ex.Message);
            Close();
        }
    }

    readonly bool localMode;
    bool closeApproved;
    bool localDirty;
    string currentFolder, currentFile, newline;
    List<string> directories = new List<string>();
    byte[] original;
    readonly Dictionary<string,byte[]> pendingOriginals = new Dictionary<string,byte[]>();
    readonly List<string> siblings = new List<string>();
    // Chromium builds the outline from accessible headings. Stream to a sibling
    // file so an interrupted export cannot truncate an existing document.
    async System.Threading.Tasks.Task ExportPdf(CoreWebView2 view, string path) {
        var options = localJson.Serialize(new {
            printBackground = true, preferCSSPageSize = true, generateTaggedPDF = true,
            generateDocumentOutline = true, transferMode = "ReturnAsStream"
        });
        var result = await view.CallDevToolsProtocolMethodAsync("Page.printToPDF", options);
        var handle = localJson.Deserialize<Dictionary<string,string>>(result)["stream"];
        var temp = Path.Combine(Path.GetDirectoryName(path), Path.GetRandomFileName());
        try {
            var read = localJson.Serialize(new { handle, size = 524288 });
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write)) {
                while (true) {
                    var response = await view.CallDevToolsProtocolMethodAsync("IO.read", read);
                    var chunk = localJson.Deserialize<Dictionary<string,object>>(response);
                    var data = (string)chunk["data"];
                    var bytes = chunk.ContainsKey("base64Encoded") && (bool)chunk["base64Encoded"]
                        ? Convert.FromBase64String(data) : Encoding.UTF8.GetBytes(data);
                    file.Write(bytes, 0, bytes.Length);
                    if ((bool)chunk["eof"]) break;
                }
                if (file.Length == 0) throw new IOException("PDF 导出失败，文件为空");
            }
            if (File.Exists(path)) File.Replace(temp, path, null);
            else File.Move(temp, path);
        } finally {
            File.Delete(temp);
            ClosePdfStream(view, handle);
        }
    }

    async void ClosePdfStream(CoreWebView2 view, string handle) {
        try {
            await view.CallDevToolsProtocolMethodAsync("IO.close", localJson.Serialize(new { handle }));
        } catch (Exception ex) {
            Debug.WriteLine(ex);
        }
    }

    readonly JavaScriptSerializer localJson = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

    static bool IsMarkdown(string file) {
        return Regex.IsMatch(file, @"\.(md|markdown)\z", RegexOptions.IgnoreCase);
    }

    void Reply(object data) {
        browser.CoreWebView2.PostWebMessageAsJson(localJson.Serialize(data));
    }

    string imageToken;
    static readonly Dictionary<string,string> imageTypes = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
        {".png","image/png"}, {".jpeg","image/jpeg"}, {".jpg","image/jpeg"}, {".svg","image/svg+xml"},
        {".gif","image/gif"}, {".webp","image/webp"}, {".bmp","image/bmp"}, {".avif","image/avif"}
    };

    Stream OpenDocumentImage(Uri uri, out string mime) {
        mime = null;
        string prefix = "/" + imageToken + "/";
        if (currentFile == null || !uri.AbsolutePath.StartsWith(prefix, StringComparison.Ordinal)) return null;
        try {
            var path = Path.GetDirectoryName(currentFile);
            foreach (var segment in uri.AbsolutePath.Substring(prefix.Length).Split('/')) {
                var part = Uri.UnescapeDataString(segment);
                if (part.Length == 0 || part.EndsWith(".") || part.EndsWith(" ") ||
                    part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return null;
                path = Path.Combine(path, part);
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return null;
            }
            if (!imageTypes.TryGetValue(Path.GetExtension(path), out mime)) return null;
            return File.OpenRead(path);
        } catch (IOException) { return null; }
          catch (UnauthorizedAccessException) { return null; }
          catch (ArgumentException) { return null; }
    }

    const int MaxTreeEntries = 4000;

    static bool IsVisibleFolder(DirectoryInfo child) {
        if ((child.Attributes & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint)) != 0) return false;
        if (child.Name.StartsWith(".")) return false;
        return !String.Equals(child.Name, "node_modules", StringComparison.OrdinalIgnoreCase);
    }

    void CollectFiles(string folder, string relative, int depth, List<string> folders, List<string> files, List<string> fileFolders) {
        if (depth > 24 || files.Count + folders.Count >= MaxTreeEntries) return;
        var dirs = new List<string>();
        var local = new List<string>();
        try {
            foreach (var child in new DirectoryInfo(folder).EnumerateDirectories())
                if (IsVisibleFolder(child)) dirs.Add(child.FullName);
            dirs.Sort(StringComparer.CurrentCultureIgnoreCase);
            foreach (var path in Directory.EnumerateFiles(folder))
                if (IsMarkdown(path)) local.Add(path);
            local.Sort(StringComparer.CurrentCultureIgnoreCase);
        } catch (Exception) { return; }
        foreach (var path in local) {
            if (files.Count + folders.Count >= MaxTreeEntries) return;
            files.Add(path);
            fileFolders.Add(relative);
        }
        foreach (var dir in dirs) {
            if (files.Count + folders.Count >= MaxTreeEntries) return;
            string name = Path.GetFileName(dir);
            string rel = relative.Length == 0 ? name : relative + "/" + name;
            folders.Add(rel);
            CollectFiles(dir, rel, depth + 1, folders, files, fileFolders);
        }
    }

    void ScanFolder(string folder, string selected) {
        var parent = Directory.GetParent(folder);
        var children = new List<string>();
        foreach (var child in new DirectoryInfo(folder).EnumerateDirectories())
            if (IsVisibleFolder(child))
                children.Add(child.FullName);
        children.Sort(StringComparer.CurrentCultureIgnoreCase);
        var paths = new List<string>();
        foreach (var path in Directory.EnumerateFiles(folder))
            if (IsMarkdown(path)) paths.Add(path);
        paths.Sort(StringComparer.CurrentCultureIgnoreCase);
        var folders = new List<string>();
        var treeFiles = new List<string>();
        var fileFolders = new List<string>();
        CollectFiles(folder, "", 0, folders, treeFiles, fileFolders);
        // Commit only after enumeration succeeds, so failed navigation keeps the editor intact.
        if (currentFolder != folder || recycled.Count == 0) {
            var backups = new List<FileInfo>();
            foreach (var basePath in System.Linq.Enumerable.Concat(new [] { folder }, folders.ConvertAll(f => Path.Combine(folder, f)))) {
                var trash = new DirectoryInfo(Path.Combine(basePath, ".notes-trash"));
                if (!trash.Exists || (trash.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                try {
                    foreach (var file in trash.EnumerateFiles()) {
                        if (backups.Count >= MaxTreeEntries) break;
                        if (IsMarkdown(file.Name) && Regex.IsMatch(file.Name, @"^[0-9a-f]{32}-.+") &&
                            (file.Attributes & FileAttributes.ReparsePoint) == 0)
                            backups.Add(file);
                    }
                } catch (UnauthorizedAccessException) {} catch (IOException) {}
            }
            recycled.Clear();
            backups.Sort((a,b) => a.CreationTimeUtc.CompareTo(b.CreationTimeUtc));
            foreach (var item in backups) {
                var name = item.Name.Substring(33);
                if (name == Path.GetFileName(name) && IsMarkdown(name))
                    recycled.Push(Tuple.Create(Path.Combine(item.Directory.Parent.FullName, name),item.FullName));
            }
        }
        currentFolder = folder;
        directories = children;
        currentFile = null;
        pendingOriginals.Clear();
        original = null;
        imageToken = null;
        sideVersions.Clear();
        siblings.Clear();
        siblings.AddRange(treeFiles);
        int index = -1;
        if (selected != null)
            index = treeFiles.FindIndex(path => String.Equals(path, selected, StringComparison.OrdinalIgnoreCase));
        // Opening a folder lands on its first Markdown document (root files first).
        if (index < 0 && treeFiles.Count > 0) index = 0;
        var files = new List<object>();
        for (int i = 0; i < treeFiles.Count; i++)
            files.Add(new { name = Path.GetFileName(treeFiles[i]), folder = fileFolders[i] });
        Reply(new { folder, recoverable = recycled.Count > 0, hasParent = parent != null, directories = children.ConvertAll(Path.GetFileName),
            names = paths.ConvertAll(Path.GetFileName), folders, files, selected = index });
    }

    byte[] ReadMarkdown(string path) {
        if (path.StartsWith(@"\\") || !IsMarkdown(path) ||
            (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("请选择本地 Markdown 文件，暂不支持链接文件。");
        if (new FileInfo(path).Length > 8 * 1024 * 1024)
            throw new IOException("本地编辑支持 8 MB 以内的文件。");
        return File.ReadAllBytes(path);
    }

    static Tuple<string,MemoryStream> DownloadWechat(string url) {
        var uri = new Uri(url);
        if (url.Length > 4096 || uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo.Length != 0 ||
            !Regex.IsMatch(uri.Host, @"^(?:(?:mmecoa|mmbiz)\.qpic|(?:mmbiz|wx|thirdwx)\.qlogo)\.cn$"))
            throw new IOException();
        var req = (System.Net.HttpWebRequest)System.Net.WebRequest.Create(uri);
        req.AllowAutoRedirect = false;
        req.Timeout = req.ReadWriteTimeout = 15000;
        using (var res = (System.Net.HttpWebResponse)req.GetResponse())
        using (var input = res.GetResponseStream()) {
            string mime = res.ContentType.Split(';')[0].Trim().ToLowerInvariant();
            if ((int)res.StatusCode != 200 || !Regex.IsMatch(mime, "^image/(gif|png|webp|jpeg)$")) throw new IOException();
            var output = new MemoryStream();
            var buffer = new byte[32768];
            int n;
            while ((n = input.Read(buffer, 0, buffer.Length)) > 0) {
                if (output.Length + n > 20 * 1024 * 1024) throw new IOException();
                output.Write(buffer, 0, n);
            }
            output.Position = 0;
            return Tuple.Create(mime, output);
        }
    }

    void StoreDocumentImage(string command) {
        var parts = command.Split(new[]{ ':' }, 3);
        if (parts.Length != 3 || currentFile == null || parts[0] != imageToken)
            throw new IOException("当前文件已切换，请重新插入图片。");
        string extension = null;
        foreach (var type in imageTypes)
            if (type.Value == parts[1]) { extension = type.Key; break; }
        if (extension == null || parts[2].Length > 32 * 1024 * 1024)
            throw new IOException("图片格式不支持或超过 24 MB。");
        var bytes = Convert.FromBase64String(parts[2]);
        var folder = Path.Combine(Path.GetDirectoryName(currentFile), "assets");
        Directory.CreateDirectory(folder);
        if ((File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("无法向链接目录写入图片。");
        var file = "image-" + Guid.NewGuid().ToString("N") + extension;
        var path = Path.Combine(folder, file);
        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write)) {
            try {
                output.Write(bytes, 0, bytes.Length);
                output.Flush(true);
            } catch {
                output.Dispose();
                File.Delete(path);
                throw;
            }
        }
        Reply(new { imagePath = "assets/" + file, imageToken });
    }

    // Only operate on paths enumerated in this folder session.
    readonly Stack<Tuple<string,string>> recycled = new Stack<Tuple<string,string>>();
    string undoPath;
    byte[] undoBytes;

    void ChangeDocument(string cmd) {
        if (localDirty || currentFolder == null) throw new IOException("请先保存修改。");
        if (cmd == "restore-file") {
            while (recycled.Count > 0 && !File.Exists(recycled.Peek().Item2)) recycled.Pop();
            if (recycled.Count == 0) throw new IOException("回收站中没有可恢复文件。");
            var pair = recycled.Peek();
            if (File.Exists(pair.Item1)) throw new IOException("原位置已有同名文件，回收站副本已保留。");
            if ((File.GetAttributes(Path.GetDirectoryName(pair.Item2)) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("回收站路径已更改。");
            ReadMarkdown(pair.Item2);
            File.Move(pair.Item2, pair.Item1);
            recycled.Pop();
            ScanFolder(currentFolder, pair.Item1);
            return;
        }
        if (currentFile == null || !siblings.Contains(currentFile) || original == null)
            throw new IOException("请先打开本地文件。");
        if (!System.Linq.Enumerable.SequenceEqual(original, ReadMarkdown(currentFile)))
            throw new IOException("文件已被外部修改，请重新扫描。");
        if (cmd == "undo-save") {
            if (undoPath != currentFile || undoBytes == null)
                throw new IOException("此文件没有可撤销的保存记录。");
            var temp = Path.Combine(Path.GetDirectoryName(currentFile), Path.GetRandomFileName());
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write)) {
                try { stream.Write(undoBytes, 0, undoBytes.Length); }
                catch { stream.Dispose(); File.Delete(temp); throw; }
            }
            try {
                if (!System.Linq.Enumerable.SequenceEqual(original, ReadMarkdown(currentFile)))
                    throw new IOException("文件已在其他程序中修改，无法撤销。");
                File.Replace(temp, currentFile, null);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
            undoBytes = null;
            ScanFolder(currentFolder, currentFile);
            return;
        }
        var trash = Directory.CreateDirectory(Path.Combine(Path.GetDirectoryName(currentFile), ".notes-trash"));
        if ((trash.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("回收站目录不能为链接。");
        var backup = Path.Combine(trash.FullName, Guid.NewGuid().ToString("N") + "-" + Path.GetFileName(currentFile));
        File.Move(currentFile, backup);
        recycled.Push(Tuple.Create(currentFile, backup));
        ScanFolder(currentFolder, null);
    }

    // Side-by-side editors must not change the primary document or its image token.
    readonly Dictionary<string,byte[]> sideVersions = new Dictionary<string,byte[]>();
    void SaveSide(string cmd) {
        int start = cmd.IndexOf(':', 5);
        if (start < 0) throw new IOException("无效的文件请求。");
        string path = siblings[int.Parse(cmd.Substring(5, start - 5))];
        byte[] observed;
        if (path == currentFile || pendingOriginals.ContainsKey(path) ||
            !sideVersions.TryGetValue(path, out observed) ||
            !System.Linq.Enumerable.SequenceEqual(observed, ReadMarkdown(path)))
            throw new IOException("文件已更改，请重新打开后再保存。");
        var encoding = new UTF8Encoding(false, true);
        var previous = encoding.GetString(observed);
        var ending = previous.Contains("\r\n") ? "\r\n" : previous.Contains("\r") ? "\r" : "\n";
        var text = cmd.Substring(start + 1).Replace("\r\n", "\n").Replace("\r", "\n").Replace("\n", ending);
        var data = encoding.GetBytes((previous.StartsWith("\uFEFF", StringComparison.Ordinal) ? "\uFEFF" : "") + text);
        if (data.Length > 8 * 1024 * 1024) throw new IOException("文件超过 8 MB。");
        var tmp = Path.Combine(Path.GetDirectoryName(path), Path.GetRandomFileName());
        using (var stream = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write)) {
            try { stream.Write(data, 0, data.Length); }
            catch { stream.Dispose(); File.Delete(tmp); throw; }
        }
        try {
            if (!System.Linq.Enumerable.SequenceEqual(observed, ReadMarkdown(path)))
                throw new IOException("文件已被外部修改，请重新打开。");
            File.Replace(tmp, path, null);
        } finally { if (File.Exists(tmp)) File.Delete(tmp); }
        undoPath = path;
        undoBytes = observed;
        sideVersions[path] = data;
        Reply(new { saved = true });
    }

    void LocalCommand(string cmd) {
        try {
            if (cmd == "trash-file" || cmd == "restore-file" || cmd == "undo-save") {
                ChangeDocument(cmd);
                return;
            }
            if (cmd.StartsWith("image:")) { StoreDocumentImage(cmd.Substring(6)); return; }
            if (cmd.StartsWith("asset:")) {
                // Reuse the active document's image-only, no-reparse-point boundary.
                string mime;
                using (var image = OpenDocumentImage(new Uri("https://images.shanhe.invalid/" + cmd.Substring(6)), out mime)) {
                    if (image == null) throw new IOException("无法读取当前文档引用的图片");
                    if (image.Length > 24 * 1024 * 1024) throw new IOException("图片超过 24 MB");
                    using (var buffer = new MemoryStream()) {
                        image.CopyTo(buffer);
                        Reply(new { type = mime, content = Convert.ToBase64String(buffer.ToArray()) });
                    }
                }
                return;
            }
            if (cmd == "clean") {
                if (currentFile != null) pendingOriginals.Remove(currentFile);
                localDirty = pendingOriginals.Count > 0;
                return;
            }
            if (cmd == "dirty") {
                if (currentFile != null) pendingOriginals[currentFile] = original;
                localDirty = true;
                return;
            }
            if (cmd == "start") {
                var file = currentFile;
                var folder = currentFolder;
                if (folder == null) {
                    var target = Path.GetFullPath(initial);
                    if (Directory.Exists(target)) folder = target;
                    else { folder = Path.GetDirectoryName(target); file = target; }
                }
                localDirty = false;
                ScanFolder(folder, file);
                return;
            }
            if (cmd == "pick" || cmd == "parent" || cmd.StartsWith("child:")) {
                if (localDirty) throw new IOException("请先保存修改。");
                string folder;
                if (cmd == "pick") {
                    using (var dialog = new FolderBrowserDialog {
                        Description = "打开 Markdown 文件夹", SelectedPath = currentFolder, ShowNewFolderButton = false
                    }) {
                        if (dialog.ShowDialog(this) != DialogResult.OK) { Reply(new { cancelled = true }); return; }
                        folder = dialog.SelectedPath;
                    }
                } else if (cmd == "parent") {
                    var parent = Directory.GetParent(currentFolder);
                    if (parent == null) throw new IOException("已在根目录。");
                    folder = parent.FullName;
                } else folder = directories[int.Parse(cmd.Substring(6))];
                ScanFolder(folder, null);
                return;
            }
            if (cmd.StartsWith("save:")) {
                var text = cmd.Substring(5).Replace("\n", newline);
                var bytes = new UTF8Encoding(false, true).GetBytes(text);
                if (original.Length >= 3 && original[0] == 239 && original[1] == 187 && original[2] == 191)
                    bytes = System.Linq.Enumerable.ToArray(System.Linq.Enumerable.Concat(Encoding.UTF8.GetPreamble(), bytes));
                if (bytes.Length > 8 * 1024 * 1024) throw new IOException("文件超过 8 MB。");
                var temp = Path.Combine(Path.GetDirectoryName(currentFile), Path.GetRandomFileName());
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write)) {
                    try { stream.Write(bytes, 0, bytes.Length); }
                    catch { stream.Dispose(); File.Delete(temp); throw; }
                }
                try {
                    if (!System.Linq.Enumerable.SequenceEqual(original, ReadMarkdown(currentFile)))
                        throw new IOException("文件已被外部修改，请先复制草稿，再重新打开。");
                    File.Replace(temp, currentFile, null);
                } finally { if (File.Exists(temp)) File.Delete(temp); }
                undoPath = currentFile;
                undoBytes = original;
                original = bytes;
                pendingOriginals.Remove(currentFile);
                localDirty = pendingOriginals.Count > 0;
                Reply(new { saved = true });
                return;
            }
            string path;
            if (cmd.StartsWith("side:")) { SaveSide(cmd); return; }
            if (cmd.StartsWith("peer:")) {
                var peer = siblings[int.Parse(cmd.Substring(5))];
                var bytes = ReadMarkdown(peer);
                var text = new UTF8Encoding(false,true).GetString(bytes).TrimStart('\uFEFF');
                if (sideVersions.Count >= 12 && !sideVersions.ContainsKey(peer))
                    sideVersions.Remove(System.Linq.Enumerable.First(sideVersions.Keys));
                sideVersions[peer] = bytes;
                Reply(new { body = text });
                return;
            }
            if (cmd.StartsWith("read:")) {
                var bytes = ReadMarkdown(siblings[int.Parse(cmd.Substring(5))]);
                Reply(new { body = new UTF8Encoding(false,true).GetString(bytes).TrimStart('\uFEFF') });
                return;
            }
            if (cmd.StartsWith("select:")) {
                int index = int.Parse(cmd.Substring(7));
                path = siblings[index];
            } else return;
            // Keep the conflict check, encoding and line endings from before editing.
            byte[] data;
            if (!pendingOriginals.TryGetValue(path, out data)) data = ReadMarkdown(path);
            int offset = data.Length >= 3 && data[0] == 239 && data[1] == 187 && data[2] == 191 ? 3 : 0;
            var content = new UTF8Encoding(false, true).GetString(data, offset, data.Length-offset);
            if (content.IndexOf('\0') >= 0) throw new IOException("请使用 UTF-8 Markdown 文件。");
            newline = content.Contains("\r\n") ? "\r\n" : content.Contains("\r") ? "\r" : "\n";
            content = content.Replace("\r\n", "\n").Replace("\r", "\n");
            currentFile = path;
            original = data;
            localDirty = pendingOriginals.Count > 0;
            imageToken = Guid.NewGuid().ToString("N");
            Reply(new { name = Path.GetFileName(path), content, imageToken });

        } catch (Exception ex) { Reply(new { error = ex.Message }); }
    }

    void External(string address) {
        Uri url;
        if (Uri.TryCreate(address,UriKind.Absolute,out url) && (url.Scheme=="https" || url.Scheme=="http") && url.Host!="shanhe.local")
            Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute=true });
    }

    void Pick() {
        using (var dialog = new OpenFileDialog()) {
            dialog.Filter = "Markdown 和备份文件|*.md;*.markdown;*.txt;*.zip";
            dialog.Multiselect = true;
            if(dialog.ShowDialog(this)==DialogResult.OK) SendFiles(dialog.FileNames);
        }
    }

    void SendFiles(string[] paths) {
        try {
            var files = new List<object>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long bytes = 0;
            Action<string,string,string> add = (file,name,type) => {
                if (!seen.Add(file)) return;
                bytes += new FileInfo(file).Length;
                if (bytes>64L*1024*1024) throw new IOException("单次导入不能超过 64 MB。");
                files.Add(new {name,content=Convert.ToBase64String(File.ReadAllBytes(file)),type});
            };
            foreach (var path in paths) {
                var file = Path.GetFullPath(path);
                if (file.StartsWith(@"\\") || !Regex.IsMatch(file,@"\.(md|markdown|txt|zip)$",RegexOptions.IgnoreCase)) throw new IOException("请选择本地 Markdown 或 ZIP 文件。");
                add(file,Path.GetFileName(file),"");
                if (file.EndsWith(".zip",StringComparison.OrdinalIgnoreCase)) continue;
                var folder = Path.GetDirectoryName(file);
                var text = File.ReadAllText(file,Encoding.UTF8);
                // Only resolve referenced images below the selected document.
                foreach(Match m in Regex.Matches(text,@"(?:<img\b[^>]*?\bsrc\s*=\s*[""']|!\[[^\]\n]*\]\(<?)([^""'\r\n<>]+?\.(?:jpg|jpeg|png|gif|webp|svg))(?=[""' >)])", RegexOptions.IgnoreCase)) {
                    var relative = Uri.UnescapeDataString(m.Groups[1].Value).Replace('\\','/');
                    if (relative.Contains(":") || relative.StartsWith("/") || relative.Contains("..")) continue;
                    var target = folder;
                    bool safe = true;
                    foreach(var part in relative.Split('/')) {
                        target=Path.Combine(target,part);
                        if((!File.Exists(target) && !Directory.Exists(target)) || (File.GetAttributes(target)&FileAttributes.ReparsePoint)!=0) {safe=false;break;}
                    }
                    if (!safe || !File.Exists(target)) continue;
                    add(target,relative,imageTypes[Path.GetExtension(target)]);
                }
            }
            var json = new JavaScriptSerializer {MaxJsonLength=128*1024*1024};
            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(files));
        } catch(Exception ex) { MessageBox.Show("无法导入文件。\n"+ex.Message,"山河笔记"); }
    }
}
