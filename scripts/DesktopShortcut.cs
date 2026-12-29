using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;

namespace CodeInBed {
    // Shared by the source launcher, the packaged launcher and the installer.
    public static class DesktopShortcut {
        const string Label = "CodeInBed";
        const string Launcher = "启动CodeInBed.cmd";
        const string IconFile = "bedside.ico";

        public static string Ensure(string folder, string desktop, bool automatic) {
            string root = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar);
            string target = Path.Combine(root, "CodeInBed.exe");
            if (!File.Exists(target)) target = Path.Combine(root, Launcher);
            string icon = Path.Combine(root, IconFile);
            string marker = Path.Combine(root, ".runtime", "desktop-shortcut.txt");
            if (!File.Exists(target) || !File.Exists(icon))
                throw new FileNotFoundException("请完整解压 CodeInBed，启动文件或图标缺失。");
            if (String.IsNullOrEmpty(desktop)) desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            if (!Directory.Exists(desktop)) throw new DirectoryNotFoundException("找不到当前用户的桌面。");
            string markerValue = root + "\n" + desktop;
            // Respect a shortcut that the user has intentionally deleted.
            if (automatic && File.Exists(marker) && File.ReadAllText(marker) == markerValue) return null;
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
            string free = null;
            try {
                for (int i = 1; i <= 100; i++) {
                    string name = Label + (i == 1 ? "" : " (" + i + ")") + ".lnk";
                    string file = Path.Combine(desktop, name);
                    if (Directory.Exists(file)) continue;
                    if (!File.Exists(file)) { if (free == null) free = file; continue; }
                    if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) continue;
                    // Another install or an unrelated shortcut may own this name.
                    dynamic previous = null;
                    try {
                        previous = shell.CreateShortcut(file);
                        if (!String.Equals((string)previous.TargetPath, target, StringComparison.OrdinalIgnoreCase)) continue;
                        if (!String.IsNullOrEmpty((string)previous.Arguments)) continue;
                        free = file;
                        break;
                    } catch (COMException) { continue; }
                    finally { if (previous != null) Marshal.FinalReleaseComObject(previous); }
                }
                if (free == null) throw new IOException("桌面同名快捷方式过多，请先整理同名文件。");
                dynamic link = shell.CreateShortcut(free);
                try {
                    link.TargetPath = target;
                    link.WorkingDirectory = root;
                    link.IconLocation = icon + ",0";
                    link.WindowStyle = 7;
                    link.Description = "启动 CodeInBed，打开本机对话或手机连接页";
                    link.Save();
                } finally { Marshal.FinalReleaseComObject(link); }
                if (!File.Exists(free)) throw new IOException("桌面快捷方式未能保存。");
                Directory.CreateDirectory(Path.GetDirectoryName(marker));
                File.WriteAllText(marker, markerValue, new UTF8Encoding(false));
                return free;
            } finally { Marshal.FinalReleaseComObject(shell); }
        }

        [STAThread]
        public static int Main(string[] args) {
            try {
                bool automatic = args.Length > 0 && args[0] == "auto";
                string root = Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\')).FullName;
                string saved = Ensure(root, null, automatic);
                if (!automatic) Console.WriteLine("已创建桌面快捷方式：" + saved);
                return 0;
            } catch (Exception ex) {
                Console.Error.WriteLine("CodeInBed 快捷方式创建失败：" + ex.Message);
                return 1;
            }
        }
    }
}
