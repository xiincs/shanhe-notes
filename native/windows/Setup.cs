using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media.Imaging;

class Setup
{
    static Stream Resource(string name)
    {
        return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
    }

    static int Install(string arguments)
    {
        string folder = Path.Combine(Path.GetTempPath(), "Shanhe-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        string file = Path.Combine(folder, "setup.exe");
        try
        {
            using (var input = Resource("payload"))
            using (var output = File.Create(file))
                input.CopyTo(output);
            using (var process = Process.Start(new ProcessStartInfo(file, arguments) { UseShellExecute = false }))
            {
                process.WaitForExit();
                return process.ExitCode;
            }
        }
        finally
        {
            try
            {
                File.Delete(file);
                Directory.Delete(folder);
            }
            catch (IOException) { }
        }
    }

    static bool ReadOption(string key, string name, bool fallback)
    {
        object value = Microsoft.Win32.Registry.GetValue(key, name, null);
        return value is int ? (int)value != 0 : fallback;
    }

    static string InstallPath(string folder)
    {
        var selected = new DirectoryInfo(folder);
        return selected.Name.Equals("ShanheNotes", StringComparison.OrdinalIgnoreCase)
            ? selected.FullName
            : Path.Combine(selected.FullName, "ShanheNotes");
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0)
        {
            string command = Environment.CommandLine;
            int end = command.StartsWith("\"") ? command.IndexOf('"', 1) + 1 : command.IndexOf(' ');
            return Install(command.Substring(end).TrimStart());
        }

        var window = (Window)XamlReader.Load(Resource("layout"));
        foreach (string name in new[] { "Logo", "Wordmark" })
            ((Image)window.FindName(name)).Source = BitmapFrame.Create(Resource(name));

        var action = (Button)window.FindName("Action");
        var close = (Button)window.FindName("CloseButton");
        var location = (TextBlock)window.FindName("Location");

        var description = (TextBlock)window.FindName("Description");
        var progress = (ProgressBar)window.FindName("Progress");
        string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                        "Programs", "ShanheNotes");
        var options = (StackPanel)window.FindName("Options");
        var path = (TextBox)window.FindName("Directory");
        var browse = (Button)window.FindName("Browse");
        var desktop = (CheckBox)window.FindName("Desktop");
        var start = (CheckBox)window.FindName("StartMenu");
        var open = (CheckBox)window.FindName("OpenWith");
        var context = (CheckBox)window.FindName("ContextMenuOption");
        const string key = @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShanheNotes";
        string previous = (string)Microsoft.Win32.Registry.GetValue(key, "InstallLocation", null);
        path.Text = previous ?? directory;
        desktop.IsChecked = ReadOption(key, "Desktop", false);
        start.IsChecked = ReadOption(key, "StartMenu", true);
        open.IsChecked = ReadOption(key, "OpenWith", true);
        context.IsChecked = ReadOption(key, "ContextMenu", true);
        browse.Click += (sender, e) =>
        {
            using (var picker = new System.Windows.Forms.FolderBrowserDialog())
            {
                picker.Description = "选择安装位置，将自动添加 ShanheNotes 子文件夹。";
                picker.SelectedPath = path.Text;
                if (picker.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                    path.Text = InstallPath(picker.SelectedPath);
            }
        };
        location.Text = "仅为当前用户安装";
        bool busy = false;
        bool installed = false;
        window.MouseLeftButtonDown += (sender, e) => window.DragMove();
        window.Closing += (sender, e) => e.Cancel = busy;
        close.Click += (sender, e) => window.Close();
        action.Click += async (sender, e) =>
        {
            if (installed)
            {
                try
                {
                    Process.Start(Path.Combine(directory, "ShanheNotes.exe"));
                    window.Close();
                }
                catch (System.ComponentModel.Win32Exception error)
                {
                    MessageBox.Show(window, error.Message, "无法启动山河笔记");
                }
                return;
            }
            try
            {
                string input = path.Text.Trim();
                if (input.Length < 3 || input[1] != ':' || input[2] != '\\' || input.IndexOfAny(new[] { '"', '*', '?', '/', '<', '>', '|' }) >= 0)
                    throw new IOException("请输入完整的本地路径，例如 D:\\Apps\\ShanheNotes。");
                directory = Path.GetFullPath(input).TrimEnd('\\');
                if (directory.Length < 3 || directory.Length > 200 || File.Exists(directory))
                    throw new IOException("请选择有效的安装文件夹，路径长度不能超过 200 个字符。");
                Directory.CreateDirectory(directory);
                if (Directory.GetFileSystemEntries(directory).Length > 0 &&
                    !(String.Equals(directory, previous ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "Programs", "ShanheNotes"), StringComparison.OrdinalIgnoreCase) &&
                      File.Exists(Path.Combine(directory, "ShanheNotes.exe"))))
                    throw new IOException("请选择空文件夹或原来的山河笔记安装目录。");
                using (File.Create(Path.Combine(directory, Guid.NewGuid().ToString("N")), 1, FileOptions.DeleteOnClose)) { }
            }
            catch (Exception error)
            {
                MessageBox.Show(window, error.Message, "请检查安装位置");
                return;
            }
            string flags = "/S" + (desktop.IsChecked == true ? " /Desktop" : "")
                + (start.IsChecked == true ? "" : " /NoStartMenu")
                + (open.IsChecked == true ? "" : " /NoOpenWith")
                + (context.IsChecked == true ? "" : " /NoContextMenu")
                + " /D=" + directory;
            options.IsEnabled = false;
            location.Text = "正在安装…";
            busy = true;
            close.IsEnabled = false;
            action.Visibility = Visibility.Collapsed;
            progress.Visibility = Visibility.Visible;

            description.Text = "正在将山河笔记安装到你的电脑。";
            try
            {
                int result = await Task.Run(() => Install(flags));
                installed = result == 0 && File.Exists(Path.Combine(directory, "ShanheNotes.exe"));
                description.Text = installed ? "安装完成，可以开始写作了" : "请关闭正在运行的山河笔记后重试。";
            }
            catch (Exception error)
            {
                description.Text = error.Message;
                description.TextWrapping = TextWrapping.Wrap;
            }
            options.IsEnabled = !installed;
            busy = false;
            close.IsEnabled = true;
            progress.Visibility = Visibility.Collapsed;
            action.Visibility = Visibility.Visible;
            location.Text = installed ? directory : "请检查安装设置后重试";
            action.Content = installed ? "打开山河笔记" : "重新安装";
        };
        window.ShowDialog();
        return installed ? 0 : 1;
    }
}
