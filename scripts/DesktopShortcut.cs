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

        // WScript.Shell can drop characters outside the Windows ANSI code page.
        // Use the Unicode shell interface for both the shortcut and its target.
        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink {}
        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellLinkW {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int count, IntPtr data, uint flags);
            void GetIDList(out IntPtr list);
            void SetIDList(IntPtr list);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int count);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int count);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int count);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
            void GetHotkey(out short key);
            void SetHotkey(short key);
            void GetShowCmd(out int mode);
            void SetShowCmd(int mode);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int count, out int index);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
            void Resolve(IntPtr hwnd, uint flags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
        }

        public sealed class Details {
            public string TargetPath, Arguments, WorkingDirectory, IconLocation;
        }
        public static Details Inspect(string file) {
            IShellLinkW link = (IShellLinkW)new ShellLink();
            try {
                ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(file, 0);
                var buffer = new StringBuilder(32768);
                var result = new Details();
                link.GetPath(buffer, buffer.Capacity, IntPtr.Zero, 4);
                result.TargetPath = buffer.ToString();
                link.GetArguments(buffer.Clear(), buffer.Capacity);
                result.Arguments = buffer.ToString();
                link.GetWorkingDirectory(buffer.Clear(), buffer.Capacity);
                result.WorkingDirectory = buffer.ToString();
                int index;
                link.GetIconLocation(buffer.Clear(), buffer.Capacity, out index);
                result.IconLocation = buffer.ToString() + "," + index;
                return result;
            } finally { Marshal.FinalReleaseComObject(link); }
        }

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
            string free = null;
            for (int i = 1; i <= 100; i++) {
                string name = Label + (i == 1 ? "" : " (" + i + ")") + ".lnk";
                string file = Path.Combine(desktop, name);
                if (Directory.Exists(file)) continue;
                if (!File.Exists(file)) { if (free == null) free = file; continue; }
                if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) continue;
                try {
                    Details previous = Inspect(file);
                    if (!String.Equals(previous.TargetPath, target, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!String.IsNullOrEmpty(previous.Arguments)) continue;
                    free = file;
                    break;
                } catch (COMException) { continue; }
                  catch (IOException) { continue; }
                  catch (UnauthorizedAccessException) { continue; }
            }
            if (free == null) throw new IOException("桌面同名快捷方式过多，请先整理同名文件。");
            IShellLinkW link = (IShellLinkW)new ShellLink();
            try {
                link.SetPath(target);
                link.SetWorkingDirectory(root);
                link.SetIconLocation(icon, 0);
                link.SetShowCmd(7);
                link.SetDescription("启动 CodeInBed，打开本机对话或手机连接页");
                ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Save(free, true);
            } finally { Marshal.FinalReleaseComObject(link); }
            if (!File.Exists(free)) throw new IOException("桌面快捷方式未能保存。");
            Directory.CreateDirectory(Path.GetDirectoryName(marker));
            File.WriteAllText(marker, markerValue, new UTF8Encoding(false));
            return free;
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
