/**
 * Returns C# (.NET Framework 4.x / C# 5 compatible) source for:
 *  1. Standalone Windows Uninstaller (`Uninstall Kaizoku.exe`)
 *  2. Standalone Windows GUI/Silent Setup Installer (`Kaizoku-Setup-<version>.exe`)
 */
export function buildUninstallerCsSource() {
  return String.raw`using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Kaizoku Uninstaller")]
[assembly: AssemblyProduct("Kaizoku")]

namespace KaizokuInstaller {
  static class UninstallProgram {
    [STAThread]
    static int Main(string[] args) {
      bool silent = false;
      foreach (string arg in args) {
        if (string.Equals(arg, "--silent", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase)) {
          silent = true;
        }
      }

      string installDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location) ?? "";
      if (!silent) {
        DialogResult res = MessageBox.Show(
          "Remove Kaizoku from:\n" + installDir + "\n\nYour AniList and watch history in AppData will be preserved.",
          "Uninstall Kaizoku",
          MessageBoxButtons.YesNo,
          MessageBoxIcon.Question
        );
        if (res != DialogResult.Yes) return 0;
      }

      try {
        foreach (Process p in Process.GetProcessesByName("Kaizoku")) {
          try {
            string pPath = p.MainModule != null ? p.MainModule.FileName : "";
            if (!string.IsNullOrEmpty(pPath) && pPath.StartsWith(installDir, StringComparison.OrdinalIgnoreCase)) {
              p.Kill();
              p.WaitForExit(3000);
            }
          } catch { }
        }
      } catch { }

      try {
        string desktopShortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Kaizoku.lnk");
        if (File.Exists(desktopShortcut)) File.Delete(desktopShortcut);
      } catch { }

      try {
        string startShortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Kaizoku.lnk");
        if (File.Exists(startShortcut)) File.Delete(startShortcut);
      } catch { }

      try {
        Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Kaizoku", false);
      } catch { }

      string selfExe = Assembly.GetExecutingAssembly().Location;
      try {
        foreach (string dir in Directory.GetDirectories(installDir)) {
          try { Directory.Delete(dir, true); } catch { }
        }
        foreach (string file in Directory.GetFiles(installDir)) {
          if (string.Equals(file, selfExe, StringComparison.OrdinalIgnoreCase)) continue;
          try { File.Delete(file); } catch { }
        }
      } catch { }

      try {
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = "cmd.exe";
        psi.Arguments = "/c ping 127.0.0.1 -n 3 > nul & rmdir /s /q " + '"' + installDir + '"';
        psi.CreateNoWindow = true;
        psi.UseShellExecute = false;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        Process.Start(psi);
      } catch { }

      if (!silent) {
        MessageBox.Show("Kaizoku has been uninstalled.", "Uninstall Complete", MessageBoxButtons.OK, MessageBoxIcon.Information);
      }
      return 0;
    }
  }
}
`;
}

export function buildSetupCsSource({ appVersion, archiveRootFolder, targetArchLabel = 'Windows x64' }) {
  const safeVersion = String(appVersion).replace(/"/g, '');
  const safeRootFolder = String(archiveRootFolder).replace(/"/g, '');
  const safeArchLabel = String(targetArchLabel).replace(/"/g, '');
  const template = String.raw`using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Kaizoku Setup")]
[assembly: AssemblyProduct("Kaizoku")]
[assembly: AssemblyVersion("__APP_VERSION__.0")]

namespace KaizokuInstaller {
  class SetupOptions {
    public string InstallDir = Path.Combine(
      Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
      "Programs",
      "Kaizoku"
    );
    public bool CreateDesktopShortcut = true;
    public bool CreateStartMenuShortcut = true;
    public bool RegisterUninstall = true;
    public bool LaunchAfterInstall = true;
    public bool Silent = false;
    public bool ShowHelp = false;
  }

  static class NativeConsole {
    [DllImport("kernel32.dll")]
    public static extern bool AttachConsole(int dwProcessId);
  }

  static class ShortcutHelper {
    public static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string description) {
      Type shellType = Type.GetTypeFromProgID("WScript.Shell");
      if (shellType == null) return;
      object shell = Activator.CreateInstance(shellType);
      if (shell == null) return;
      try {
        object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
        if (shortcut == null) return;
        Type scType = shortcut.GetType();
        scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
        scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
        scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath + ",0" });
        scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
        scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
      } finally {
        if (Marshal.IsComObject(shell)) Marshal.ReleaseComObject(shell);
      }
    }
  }

  static class InstallerCore {
    public const string AppVersion = "__APP_VERSION__";
    public const string ArchiveRootPrefix = "__ARCHIVE_ROOT__/";

    public static void RunInstall(SetupOptions opts, Action<int, string> onProgress) {
      string installDir = Path.GetFullPath(opts.InstallDir.Trim());
      if (string.IsNullOrEmpty(installDir)) {
        throw new InvalidOperationException("Destination folder cannot be empty.");
      }

      if (onProgress != null) onProgress(2, "Closing running Kaizoku instances...");
      try {
        foreach (Process p in Process.GetProcessesByName("Kaizoku")) {
          try {
            string pPath = p.MainModule != null ? p.MainModule.FileName : "";
            if (!string.IsNullOrEmpty(pPath) && pPath.StartsWith(installDir, StringComparison.OrdinalIgnoreCase)) {
              p.Kill();
              p.WaitForExit(4000);
            }
          } catch { }
        }
      } catch { }

      Directory.CreateDirectory(installDir);

      Assembly asm = Assembly.GetExecutingAssembly();
      long totalExtractedBytes = 0;

      using (Stream zipStream = asm.GetManifestResourceStream("Kaizoku.Payload.zip")) {
        if (zipStream == null) {
          throw new InvalidOperationException("Embedded payload missing from setup executable.");
        }
        using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read)) {
          int total = Math.Max(1, archive.Entries.Count);
          int count = 0;
          foreach (ZipArchiveEntry entry in archive.Entries) {
            count++;
            string rel = entry.FullName.Replace('\\', '/');
            if (rel.StartsWith(ArchiveRootPrefix, StringComparison.OrdinalIgnoreCase)) {
              rel = rel.Substring(ArchiveRootPrefix.Length);
            }
            rel = rel.TrimStart('/');
            if (string.IsNullOrEmpty(rel)) continue;

            string destPath = Path.GetFullPath(Path.Combine(installDir, rel.Replace('/', Path.DirectorySeparatorChar)));
            if (!destPath.StartsWith(installDir, StringComparison.OrdinalIgnoreCase)) {
              throw new InvalidOperationException("Blocked unsafe archive path: " + rel);
            }

            if (rel.EndsWith("/")) {
              Directory.CreateDirectory(destPath);
              continue;
            }

            string parent = Path.GetDirectoryName(destPath);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);

            using (Stream inStream = entry.Open())
            using (FileStream outStream = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None)) {
              inStream.CopyTo(outStream);
            }
            totalExtractedBytes += entry.Length;

            if (onProgress != null && (count % 5 == 0 || count == total)) {
              int pct = 5 + (int)Math.Round((count / (double)total) * 85.0);
              onProgress(Math.Min(90, pct), "Extracting: " + rel);
            }
          }
        }
      }

      if (onProgress != null) onProgress(92, "Writing uninstaller...");
      string uninstallerDest = Path.Combine(installDir, "Uninstall Kaizoku.exe");
      using (Stream uStream = asm.GetManifestResourceStream("Kaizoku.Uninstall.exe")) {
        if (uStream != null) {
          using (FileStream outU = new FileStream(uninstallerDest, FileMode.Create, FileAccess.Write, FileShare.None)) {
            uStream.CopyTo(outU);
          }
        }
      }

      string appExe = Path.Combine(installDir, "Kaizoku.exe");

      if (opts.CreateDesktopShortcut) {
        if (onProgress != null) onProgress(95, "Creating Desktop shortcut...");
        string desktopLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Kaizoku.lnk");
        ShortcutHelper.CreateShortcut(desktopLink, appExe, installDir, "Stream Anime with Kaizoku");
      }

      if (opts.CreateStartMenuShortcut) {
        if (onProgress != null) onProgress(97, "Creating Start Menu shortcut...");
        string startDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        Directory.CreateDirectory(startDir);
        string startLink = Path.Combine(startDir, "Kaizoku.lnk");
        ShortcutHelper.CreateShortcut(startLink, appExe, installDir, "Stream Anime with Kaizoku");
      }

      if (opts.RegisterUninstall) {
        if (onProgress != null) onProgress(99, "Registering in Windows Installed Apps...");
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Kaizoku")) {
          if (key != null) {
            key.SetValue("DisplayName", "Kaizoku");
            key.SetValue("DisplayVersion", AppVersion);
            key.SetValue("Publisher", "Kaizoku");
            key.SetValue("InstallLocation", installDir);
            key.SetValue("DisplayIcon", appExe + ",0");
            key.SetValue("UninstallString", '"' + uninstallerDest + '"');
            key.SetValue("QuietUninstallString", '"' + uninstallerDest + '"' + " --silent");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            key.SetValue("EstimatedSize", (int)Math.Max(1, totalExtractedBytes / 1024), RegistryValueKind.DWord);
          }
        }
      }

      if (onProgress != null) onProgress(100, "Installation complete.");
    }
  }

  class SetupForm : Form {
    private readonly SetupOptions opts;
    private readonly TextBox dirBox;
    private readonly CheckBox desktopChk;
    private readonly CheckBox startChk;
    private readonly CheckBox launchChk;
    private readonly ProgressBar progressBar;
    private readonly Label statusLabel;
    private readonly Button installBtn;
    private readonly Button browseBtn;
    private readonly Button cancelBtn;
    private bool installing = false;
    private bool installed = false;

    public SetupForm(SetupOptions options) {
      this.opts = options;
      Text = "Kaizoku Setup — v" + InstallerCore.AppVersion;
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      StartPosition = FormStartPosition.CenterScreen;
      ClientSize = new Size(500, 320);
      BackColor = Color.FromArgb(14, 14, 18);
      ForeColor = Color.FromArgb(242, 242, 245);
      Font = new Font("Segoe UI", 9.5f);
      try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

      Label title = new Label();
      title.Text = "Install Kaizoku Desktop";
      title.Font = new Font("Segoe UI", 16f, FontStyle.Bold);
      title.Location = new Point(24, 20);
      title.Size = new Size(452, 32);
      Controls.Add(title);

      Label subtitle = new Label();
      subtitle.Text = "Version " + InstallerCore.AppVersion + " · __ARCH_LABEL__";
      subtitle.ForeColor = Color.FromArgb(165, 165, 180);
      subtitle.Location = new Point(26, 54);
      subtitle.Size = new Size(450, 20);
      Controls.Add(subtitle);

      Label dirLabel = new Label();
      dirLabel.Text = "Destination Folder";
      dirLabel.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
      dirLabel.Location = new Point(24, 90);
      dirLabel.Size = new Size(200, 18);
      Controls.Add(dirLabel);

      dirBox = new TextBox();
      dirBox.Text = opts.InstallDir;
      dirBox.BackColor = Color.FromArgb(26, 26, 32);
      dirBox.ForeColor = Color.White;
      dirBox.BorderStyle = BorderStyle.FixedSingle;
      dirBox.Location = new Point(24, 112);
      dirBox.Size = new Size(364, 26);
      Controls.Add(dirBox);

      browseBtn = new Button();
      browseBtn.Text = "Browse...";
      browseBtn.FlatStyle = FlatStyle.Flat;
      browseBtn.BackColor = Color.FromArgb(36, 36, 44);
      browseBtn.ForeColor = Color.White;
      browseBtn.Location = new Point(396, 111);
      browseBtn.Size = new Size(80, 26);
      browseBtn.Click += delegate {
        using (FolderBrowserDialog fbd = new FolderBrowserDialog()) {
          fbd.SelectedPath = dirBox.Text;
          if (fbd.ShowDialog() == DialogResult.OK) {
            dirBox.Text = Path.Combine(fbd.SelectedPath, "Kaizoku");
          }
        }
      };
      Controls.Add(browseBtn);

      desktopChk = new CheckBox();
      desktopChk.Text = "Create Desktop shortcut";
      desktopChk.Checked = opts.CreateDesktopShortcut;
      desktopChk.Location = new Point(24, 152);
      desktopChk.Size = new Size(220, 22);
      Controls.Add(desktopChk);

      startChk = new CheckBox();
      startChk.Text = "Create Start Menu shortcut";
      startChk.Checked = opts.CreateStartMenuShortcut;
      startChk.Location = new Point(254, 152);
      startChk.Size = new Size(220, 22);
      Controls.Add(startChk);

      launchChk = new CheckBox();
      launchChk.Text = "Launch Kaizoku after installation";
      launchChk.Checked = opts.LaunchAfterInstall;
      launchChk.Location = new Point(24, 178);
      launchChk.Size = new Size(320, 22);
      Controls.Add(launchChk);

      progressBar = new ProgressBar();
      progressBar.Location = new Point(24, 216);
      progressBar.Size = new Size(452, 18);
      progressBar.Style = ProgressBarStyle.Continuous;
      Controls.Add(progressBar);

      statusLabel = new Label();
      statusLabel.Text = "Ready to install.";
      statusLabel.ForeColor = Color.FromArgb(170, 170, 185);
      statusLabel.Location = new Point(24, 238);
      statusLabel.Size = new Size(452, 20);
      Controls.Add(statusLabel);

      installBtn = new Button();
      installBtn.Text = "Install";
      installBtn.FlatStyle = FlatStyle.Flat;
      installBtn.BackColor = Color.White;
      installBtn.ForeColor = Color.FromArgb(10, 10, 14);
      installBtn.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
      installBtn.Location = new Point(284, 272);
      installBtn.Size = new Size(96, 32);
      installBtn.Click += OnInstallClick;
      Controls.Add(installBtn);

      cancelBtn = new Button();
      cancelBtn.Text = "Cancel";
      cancelBtn.FlatStyle = FlatStyle.Flat;
      cancelBtn.BackColor = Color.FromArgb(36, 36, 44);
      cancelBtn.ForeColor = Color.White;
      cancelBtn.Location = new Point(388, 272);
      cancelBtn.Size = new Size(88, 32);
      cancelBtn.Click += delegate { if (!installing) Close(); };
      Controls.Add(cancelBtn);
    }

    private void OnInstallClick(object sender, EventArgs e) {
      if (installed) {
        if (launchChk.Checked) {
          string appExe = Path.Combine(opts.InstallDir, "Kaizoku.exe");
          if (File.Exists(appExe)) {
            Process.Start(new ProcessStartInfo(appExe) { WorkingDirectory = opts.InstallDir, UseShellExecute = true });
          }
        }
        Close();
        return;
      }
      if (installing) return;
      installing = true;
      opts.InstallDir = dirBox.Text;
      opts.CreateDesktopShortcut = desktopChk.Checked;
      opts.CreateStartMenuShortcut = startChk.Checked;
      opts.LaunchAfterInstall = launchChk.Checked;

      dirBox.Enabled = false;
      browseBtn.Enabled = false;
      desktopChk.Enabled = false;
      startChk.Enabled = false;
      installBtn.Enabled = false;
      cancelBtn.Enabled = false;

      ThreadPool.QueueUserWorkItem(delegate {
        try {
          InstallerCore.RunInstall(opts, delegate(int pct, string msg) {
            if (IsDisposed) return;
            BeginInvoke((MethodInvoker)delegate {
              progressBar.Value = Math.Max(0, Math.Min(100, pct));
              statusLabel.Text = msg;
            });
          });
          if (!IsDisposed) {
            BeginInvoke((MethodInvoker)delegate {
              installing = false;
              installed = true;
              progressBar.Value = 100;
              statusLabel.Text = "Installed to " + opts.InstallDir;
              installBtn.Text = launchChk.Checked ? "Finish & Launch" : "Finish";
              installBtn.Enabled = true;
            });
          }
        } catch (Exception ex) {
          if (!IsDisposed) {
            BeginInvoke((MethodInvoker)delegate {
              installing = false;
              dirBox.Enabled = true;
              browseBtn.Enabled = true;
              desktopChk.Enabled = true;
              startChk.Enabled = true;
              installBtn.Enabled = true;
              cancelBtn.Enabled = true;
              statusLabel.Text = "Installation failed.";
              MessageBox.Show("Install failed:\n" + ex.Message, "Kaizoku Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            });
          }
        }
      });
    }
  }

  static class SetupProgram {
    static SetupOptions ParseArgs(string[] args) {
      SetupOptions opts = new SetupOptions();
      foreach (string raw in args) {
        if (string.Equals(raw, "--help", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(raw, "/?", StringComparison.OrdinalIgnoreCase)) {
          opts.ShowHelp = true;
        } else if (string.Equals(raw, "--silent", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(raw, "/S", StringComparison.OrdinalIgnoreCase)) {
          opts.Silent = true;
        } else if (raw.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase)) {
          opts.InstallDir = raw.Substring("--dir=".Length).Trim('"');
        } else if (string.Equals(raw, "--no-shortcuts", StringComparison.OrdinalIgnoreCase)) {
          opts.CreateDesktopShortcut = false;
          opts.CreateStartMenuShortcut = false;
        } else if (string.Equals(raw, "--no-register", StringComparison.OrdinalIgnoreCase)) {
          opts.RegisterUninstall = false;
        } else if (string.Equals(raw, "--no-launch", StringComparison.OrdinalIgnoreCase)) {
          opts.LaunchAfterInstall = false;
        }
      }
      return opts;
    }

    [STAThread]
    static int Main(string[] args) {
      SetupOptions opts = ParseArgs(args);
      if (opts.ShowHelp) {
        NativeConsole.AttachConsole(-1);
        Console.WriteLine("Kaizoku Setup v" + InstallerCore.AppVersion);
        Console.WriteLine("Usage: Kaizoku-Setup.exe [--silent] [--dir=PATH] [--no-shortcuts] [--no-register] [--no-launch]");
        return 0;
      }
      if (opts.Silent) {
        NativeConsole.AttachConsole(-1);
        InstallerCore.RunInstall(opts, delegate(int pct, string msg) {
          if (pct == 100 || pct <= 5) Console.WriteLine("[" + pct + "%] " + msg);
        });
        if (opts.LaunchAfterInstall) {
          string appExe = Path.Combine(opts.InstallDir, "Kaizoku.exe");
          if (File.Exists(appExe)) {
            Process.Start(new ProcessStartInfo(appExe) { WorkingDirectory = opts.InstallDir, UseShellExecute = true });
          }
        }
        return 0;
      }

      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new SetupForm(opts));
      return 0;
    }
  }
}
`;
  return template
    .replace(/__APP_VERSION__/g, safeVersion)
    .replace(/__ARCHIVE_ROOT__/g, safeRootFolder)
    .replace(/__ARCH_LABEL__/g, safeArchLabel);
}
