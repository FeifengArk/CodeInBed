using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Security.Cryptography;

namespace CodeInBed {
    public static class Installer {
        static readonly Assembly Package = typeof(Installer).Assembly;
        static readonly Version Release = Package.GetName().Version;
        static readonly string FolderName = "CodeInBed-v" + Release.ToString(Release.Build == 0 ? 2 : 3);

        static void Verify(string root) {
            using (var manifest = new StreamReader(Package.GetManifestResourceStream("CodeInBed.Files")))
            using (var sha = SHA256.Create()) {
                string line;
                while ((line = manifest.ReadLine()) != null) {
                    string path = Path.Combine(root, line.Substring(66));
                    if (!File.Exists(path) || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("安装文件缺失或已移动。请按住 Shift 双击安装程序，另选文件夹。");
                    using (var file = File.OpenRead(path)) {
                        var actual = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
                        if (!String.Equals(actual,line.Substring(0,64),StringComparison.OrdinalIgnoreCase))
                            throw new IOException("安装文件已更改。保留原文件，请按住 Shift 双击安装程序，另选文件夹。");
                    }
                }
            }
        }

        public static string Locate(string parent) {
            string root = Path.GetFullPath(Path.Combine(parent, FolderName));
            if (Directory.Exists(root) && (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("请选择本机上的普通文件夹。");
            if (!Directory.Exists(root) || Directory.GetFileSystemEntries(root).Length == 0)
                Extract(root);
            else if (!File.Exists(Path.Combine(root,".runtime","installed.txt")))
                throw new IOException("已有同名目录，未覆盖任何文件。请按住 Shift 双击安装程序，另选文件夹。");
            Verify(root);
            return root;
        }

        // Extract only the bundled release into an empty directory. An old
        // installation may contain pairing data, so never merge or overwrite.
        static void Extract(string directory) {
            string root = Path.GetFullPath(directory).TrimEnd('\\');
            if (root.Length < 4 || !Path.IsPathRooted(root) || root.StartsWith(@"\\"))
                throw new IOException("请选择本机上的普通文件夹。");
            if (Directory.Exists(root) && (Directory.GetFileSystemEntries(root).Length != 0 ||
                (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0))
                throw new IOException("目标文件夹已有内容或是链接，请另选空文件夹。已有文件会保留。");
            const string prefix = "CodeInBed/";
            HashSet<string> names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (Stream stream = typeof(Installer).Assembly.GetManifestResourceStream("CodeInBed.Payload"))
            using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read)) {
                foreach (ZipArchiveEntry e in archive.Entries) {
                    if (!e.FullName.StartsWith(prefix, StringComparison.Ordinal) || e.FullName.IndexOfAny(new char[]{'\\',':'}) >= 0)
                        throw new InvalidDataException("安装包文件名无效。");
                    string relative = e.FullName.Substring(prefix.Length);
                    foreach (string part in relative.Split('/')) {
                        if (part == "" || part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" ") ||
                            part.Equals(".runtime", StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("安装包目录无效。");
                    }
                    string full = Path.GetFullPath(Path.Combine(root, relative));
                    if (!full.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase) || !names.Add(relative))
                        throw new InvalidDataException("安装包路径重复或越界。");
                }
                if (!names.Contains("启动CodeInBed.cmd") || !names.Contains("bedside.ico") || !names.Contains("server.mjs") || !names.Contains("CodeInBed.exe") || !names.Contains("bin/node.exe") || !names.Contains("bin/LICENSE"))
                    throw new InvalidDataException("安装包缺少必要文件。");
                foreach (ZipArchiveEntry e in archive.Entries) {
                    string full = Path.Combine(root, e.FullName.Substring(prefix.Length));
                    Directory.CreateDirectory(Path.GetDirectoryName(full));
                    using (Stream input = e.Open())
                    using (FileStream output = new FileStream(full,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                        input.CopyTo(output);
                }
            }
            Directory.CreateDirectory(Path.Combine(root, ".runtime"));
            File.WriteAllText(Path.Combine(root,".runtime","installed.txt"), FolderName);
        }

        [STAThread]
        public static void Main(string[] args) {
            Launcher.Run(delegate {
                string parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
                if (Array.IndexOf(args, "--choose") >= 0 || (Control.ModifierKeys & Keys.Shift) != 0) {
                    using (var pick = new FolderBrowserDialog()) {
                        pick.Description = "选择父目录。程序将在其中创建 " + FolderName + " 文件夹并打开本机网页。";
                        pick.ShowNewFolderButton = true;
                        if (pick.ShowDialog() != DialogResult.OK) return null;
                        parent = pick.SelectedPath;
                    }
                }
                return Locate(parent);
            });
        }
    }
}
