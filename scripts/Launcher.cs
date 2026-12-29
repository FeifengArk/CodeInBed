using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace CodeInBed {
    // Both the installed program and the self-extractor use the same startup path.
    public static class Launcher {
        public static string LocalPage(string value) {
            var match = Regex.Match(value.Trim(), @"\Ahttp://127\.0\.0\.1:([0-9]{4,5})/(?:connect)?\z");
            if (!match.Success || int.Parse(match.Groups[1].Value) < 1024 || int.Parse(match.Groups[1].Value) > 65535)
                throw new IOException("服务没有返回有效的本机网址。请重新启动 CodeInBed。");
            return match.Value;
        }

        public static string Prepare(string directory, string desktop) {
            string root = Path.GetFullPath(directory);
            string node = Path.Combine(root, "bin", "node.exe");
            if (!File.Exists(node) || !File.Exists(Path.Combine(root, "manage.mjs")))
                throw new IOException("CodeInBed 文件不完整，请重新解压到空文件夹。");
            var start = new ProcessStartInfo(node, "manage.mjs start") {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            using (var child = Process.Start(start)) {
                var output = child.StandardOutput.ReadToEndAsync();
                var errors = child.StandardError.ReadToEndAsync();
                if (!child.WaitForExit(45000))
                    throw new IOException("本机服务启动超时，请检查目录中的 .runtime\\err.log。");
                if (child.ExitCode != 0) throw new IOException(errors.Result.Trim());
                string url = LocalPage(output.Result.Split('\n')[0]);
                try { DesktopShortcut.Ensure(root, desktop, true); }
                catch (Exception ex) {
                    // A redirected or read-only desktop must not block the app.
                    try { File.WriteAllText(Path.Combine(root, ".runtime", "shortcut-error.log"), ex.Message); }
                    catch (IOException) {} catch (UnauthorizedAccessException) {}
                }
                return url;
            }
        }

        public static void Run(Func<string> locate) {
            Application.EnableVisualStyles();
            string url = null;
            try {
                using (var gate = new Mutex(false, @"Local\CodeInBed.OpenWindow")) {
                    bool acquired;
                    try { acquired = gate.WaitOne(0); } catch (AbandonedMutexException) { acquired = true; }
                    if (!acquired) return;
                    try {
                        var root = locate();
                        if (root == null) return;
                        url = Prepare(root, null);
                        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                    } finally { gate.ReleaseMutex(); }
                }
            } catch (Exception ex) {
                string message = url == null ? "无法启动 CodeInBed。\n" + ex.Message :
                    "网页服务已启动，请在浏览器中打开\n" + url;
                MessageBox.Show(message, "CodeInBed", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
        [STAThread]
        public static void Main() { Run(delegate { return AppDomain.CurrentDomain.BaseDirectory; }); }
    }
}
