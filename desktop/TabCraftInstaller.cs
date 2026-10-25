using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

class TabCraftInstaller : Form
{
    private CheckBox chkDesktop;
    private CheckBox chkStartMenu;
    private CheckBox chkLaunch;
    private TextBox txtInstallDir;
    private Button btnInstall;
    private Button btnUninstall;
    private Button btnCancel;
    private Label lblStatus;

    private static string DefaultInstallDir
    {
        get
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "TabCraft"
            );
        }
    }

    public TabCraftInstaller()
    {
        this.Text = "TabCraft — PCアプリ インストーラー";
        this.Size = new Size(540, 390);
        this.FormBorderStyle = FormBorderStyle.FixedDialog;
        this.MaximizeBox = false;
        this.StartPosition = FormStartPosition.CenterScreen;
        this.BackColor = Color.FromArgb(15, 23, 42);
        this.ForeColor = Color.FromArgb(241, 245, 249);
        this.Font = new Font("Yu Gothic UI", 9.5f, FontStyle.Regular);

        try
        {
            this.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch { }

        Panel header = new Panel();
        header.Dock = DockStyle.Top;
        header.Height = 76;
        header.BackColor = Color.FromArgb(30, 41, 59);

        Label title = new Label();
        title.Text = "🎸 TabCraft デスクトップアプリ セットアップ";
        title.Font = new Font("Yu Gothic UI", 14f, FontStyle.Bold);
        title.ForeColor = Color.FromArgb(56, 189, 248);
        title.Location = new Point(20, 14);
        title.AutoSize = true;

        Label sub = new Label();
        sub.Text = "ギター専用 直感五線譜＆TAB譜制作スタジオをパソコンにインストールします。";
        sub.Font = new Font("Yu Gothic UI", 9f, FontStyle.Regular);
        sub.ForeColor = Color.FromArgb(203, 213, 225);
        sub.Location = new Point(22, 45);
        sub.AutoSize = true;

        header.Controls.Add(title);
        header.Controls.Add(sub);
        this.Controls.Add(header);

        Label lblDir = new Label();
        lblDir.Text = "インストール先フォルダ:";
        lblDir.Location = new Point(24, 92);
        lblDir.AutoSize = true;
        this.Controls.Add(lblDir);

        txtInstallDir = new TextBox();
        txtInstallDir.Text = DefaultInstallDir;
        txtInstallDir.Location = new Point(24, 116);
        txtInstallDir.Size = new Size(476, 26);
        txtInstallDir.BackColor = Color.FromArgb(30, 41, 59);
        txtInstallDir.ForeColor = Color.White;
        txtInstallDir.BorderStyle = BorderStyle.FixedSingle;
        this.Controls.Add(txtInstallDir);

        chkDesktop = new CheckBox();
        chkDesktop.Text = "デスクトップにショートカットアイコンを作成する (推奨)";
        chkDesktop.Checked = true;
        chkDesktop.Location = new Point(26, 156);
        chkDesktop.AutoSize = true;
        this.Controls.Add(chkDesktop);

        chkStartMenu = new CheckBox();
        chkStartMenu.Text = "スタートメニュー（すべてのアプリ）に登録する";
        chkStartMenu.Checked = true;
        chkStartMenu.Location = new Point(26, 186);
        chkStartMenu.AutoSize = true;
        this.Controls.Add(chkStartMenu);

        chkLaunch = new CheckBox();
        chkLaunch.Text = "インストール完了後に TabCraft デスクトップ版をすぐ起動する";
        chkLaunch.Checked = true;
        chkLaunch.Location = new Point(26, 216);
        chkLaunch.AutoSize = true;
        this.Controls.Add(chkLaunch);

        lblStatus = new Label();
        lblStatus.Text = "「インストールして起動」を押すと数秒でセットアップが完了します。";
        lblStatus.ForeColor = Color.FromArgb(148, 163, 184);
        lblStatus.Location = new Point(24, 255);
        lblStatus.Size = new Size(476, 24);
        this.Controls.Add(lblStatus);

        btnInstall = new Button();
        btnInstall.Text = "🚀 インストールして起動";
        btnInstall.Font = new Font("Yu Gothic UI", 10f, FontStyle.Bold);
        btnInstall.BackColor = Color.FromArgb(37, 99, 235);
        btnInstall.ForeColor = Color.White;
        btnInstall.FlatStyle = FlatStyle.Flat;
        btnInstall.FlatAppearance.BorderSize = 0;
        btnInstall.Location = new Point(24, 292);
        btnInstall.Size = new Size(220, 40);
        btnInstall.Cursor = Cursors.Hand;
        btnInstall.Click += OnInstallClick;
        this.Controls.Add(btnInstall);

        btnUninstall = new Button();
        btnUninstall.Text = "アンインストール";
        btnUninstall.BackColor = Color.FromArgb(51, 65, 85);
        btnUninstall.ForeColor = Color.FromArgb(248, 113, 113);
        btnUninstall.FlatStyle = FlatStyle.Flat;
        btnUninstall.FlatAppearance.BorderSize = 0;
        btnUninstall.Location = new Point(256, 292);
        btnUninstall.Size = new Size(130, 40);
        btnUninstall.Cursor = Cursors.Hand;
        btnUninstall.Click += OnUninstallClick;
        this.Controls.Add(btnUninstall);

        btnCancel = new Button();
        btnCancel.Text = "閉じる";
        btnCancel.BackColor = Color.FromArgb(51, 65, 85);
        btnCancel.ForeColor = Color.White;
        btnCancel.FlatStyle = FlatStyle.Flat;
        btnCancel.FlatAppearance.BorderSize = 0;
        btnCancel.Location = new Point(398, 292);
        btnCancel.Size = new Size(102, 40);
        btnCancel.Cursor = Cursors.Hand;
        btnCancel.Click += (s, e) => this.Close();
        this.Controls.Add(btnCancel);
    }

    private void OnInstallClick(object sender, EventArgs e)
    {
        try
        {
            btnInstall.Enabled = false;
            lblStatus.Text = "ファイルをコピーしてショートカットを作成しています...";
            Application.DoEvents();

            string targetDir = txtInstallDir.Text.Trim();
            PerformInstall(targetDir, chkDesktop.Checked, chkStartMenu.Checked, chkLaunch.Checked);

            lblStatus.ForeColor = Color.FromArgb(74, 222, 128);
            lblStatus.Text = "✓ インストールが完了しました！";
            MessageBox.Show(
                "TabCraft のインストールが完了しました！\n\n" +
                "・デスクトップおよびスタートメニューの「TabCraft」アイコンからいつでも起動できます。\n" +
                "・インストール先: " + targetDir,
                "TabCraft セットアップ完了",
                MessageBoxButtons.OK,
                MessageBoxIcon.Information
            );
            this.Close();
        }
        catch (Exception ex)
        {
            btnInstall.Enabled = true;
            lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
            lblStatus.Text = "エラーが発生しました: " + ex.Message;
            MessageBox.Show("インストール中にエラーが発生しました:\n" + ex.Message, "TabCraft セットアップ", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private void OnUninstallClick(object sender, EventArgs e)
    {
        if (MessageBox.Show("TabCraft デスクトップアプリをアンインストールしますか？\n（制作した楽譜データは保持されます）", "アンインストール確認", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
            return;
        PerformUninstall(txtInstallDir.Text.Trim());
        MessageBox.Show("TabCraft をアンインストールしました。", "TabCraft", MessageBoxButtons.OK, MessageBoxIcon.Information);
        this.Close();
    }

    private static void StopRunningTabCraftProcesses(string targetDir)
    {
        // 1. ローカル同期サーバーへ安全停止リクエストを送信
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:49188/api/shutdown");
            req.Method = "POST";
            req.Timeout = 500;
            req.ReadWriteTimeout = 500;
            req.ContentLength = 0;
            using (WebResponse res = req.GetResponse()) { }
        }
        catch { }

        // 2. 稼働中の TabCraft プロセスをすべて終了
        int selfPid = Process.GetCurrentProcess().Id;
        try
        {
            foreach (Process p in Process.GetProcessesByName("TabCraft"))
            {
                if (p.Id == selfPid) continue;
                try
                {
                    p.Kill();
                    p.WaitForExit(3000);
                }
                catch { }
            }
        }
        catch { }

        // 3. taskkill でも確実にプロセスツリーごと停止
        try
        {
            ProcessStartInfo tk = new ProcessStartInfo("taskkill.exe", "/F /IM TabCraft.exe /T")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            using (Process p = Process.Start(tk))
            {
                if (p != null) p.WaitForExit(2000);
            }
        }
        catch { }

        // 4. TabCraft.exe のファイルロックが解除されるまで待機（最大2秒）
        if (!string.IsNullOrEmpty(targetDir))
        {
            string exePath = Path.Combine(targetDir, "TabCraft.exe");
            for (int i = 0; i < 10; i++)
            {
                if (!File.Exists(exePath)) break;
                try
                {
                    using (FileStream fs = new FileStream(exePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                    {
                        break;
                    }
                }
                catch
                {
                    Thread.Sleep(200);
                }
            }

            // 過去の退避ファイル (.old_*) があれば掃除
            try
            {
                if (Directory.Exists(targetDir))
                {
                    foreach (string oldFile in Directory.GetFiles(targetDir, "*.old_*"))
                    {
                        try { File.Delete(oldFile); } catch { }
                    }
                }
            }
            catch { }
        }
    }

    public static void PerformInstall(string targetDir, bool makeDesktopShortcut, bool makeStartMenuShortcut, bool launchAfter)
    {
        StopRunningTabCraftProcesses(targetDir);
        Directory.CreateDirectory(targetDir);

        // 1. 埋め込みZipペイロードがあれば展開
        Assembly asm = Assembly.GetExecutingAssembly();
        using (Stream resStream = asm.GetManifestResourceStream("TabCraftPayload.zip"))
        {
            if (resStream != null)
            {
                string tmpZip = Path.Combine(Path.GetTempPath(), "TabCraftPayload_" + Guid.NewGuid().ToString("N") + ".zip");
                try
                {
                    using (FileStream fs = new FileStream(tmpZip, FileMode.Create, FileAccess.Write))
                    {
                        resStream.CopyTo(fs);
                    }
                    ExtractZipOverwrite(tmpZip, targetDir);
                }
                finally
                {
                    try { File.Delete(tmpZip); } catch { }
                }
            }
        }

        // 2. もしインストーラーと同じフォルダに最新のソースファイルがあれば上書きコピー
        string srcDir = AppDomain.CurrentDomain.BaseDirectory;
        if (File.Exists(Path.Combine(srcDir, "index.html")) &&
            !string.Equals(Path.GetFullPath(srcDir).TrimEnd('\\'), Path.GetFullPath(targetDir).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
        {
            CopyDirectoryRecursive(srcDir, targetDir);
        }

        // インストーラー自身もアンインストーラーとして配置
        string selfExe = Application.ExecutablePath;
        string uninstExe = Path.Combine(targetDir, "TabCraft-Setup.exe");
        try
        {
            if (!string.Equals(Path.GetFullPath(selfExe), Path.GetFullPath(uninstExe), StringComparison.OrdinalIgnoreCase))
            {
                File.Copy(selfExe, uninstExe, true);
            }
        }
        catch { }

        string exePath = Path.Combine(targetDir, "TabCraft.exe");
        string icoPath = Path.Combine(targetDir, "assets", "icon.ico");
        if (!File.Exists(icoPath)) icoPath = exePath;

        // 3. デスクトップショートカット作成
        if (makeDesktopShortcut)
        {
            string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            CleanupOldShortcuts(desktopDir);
            CreateShortcut(Path.Combine(desktopDir, "TabCraft.lnk"), exePath, targetDir, icoPath, "ギター専用 直感五線譜＆TAB譜制作アプリ TabCraft");
        }

        // 4. スタートメニューショートカット作成
        if (makeStartMenuShortcut)
        {
            string startMenuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs");
            CleanupOldShortcuts(startMenuDir);
            CreateShortcut(Path.Combine(startMenuDir, "TabCraft.lnk"), exePath, targetDir, icoPath, "ギター専用 直感五線譜＆TAB譜制作アプリ TabCraft");
        }

        // 5. Windows「インストールされているアプリ」レジストリ登録 ＆ クラウド同期サーバー自動起動登録 (HKCU)
        try
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\TabCraft"))
            {
                if (key != null)
                {
                    key.SetValue("DisplayName", "TabCraft — ギター専用直感スコアエディタ");
                    key.SetValue("DisplayVersion", "1.3.0");
                    key.SetValue("Publisher", "TabCraft Studio");
                    key.SetValue("DisplayIcon", icoPath);
                    key.SetValue("InstallLocation", targetDir);
                    key.SetValue("UninstallString", "\"" + uninstExe + "\" /uninstall");
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            using (RegistryKey runKey = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
            {
                if (runKey != null)
                {
                    runKey.SetValue("TabCraftCloudSync", "\"" + exePath + "\" --server");
                }
            }
        }
        catch { }

        // 6. バックグラウンド同期サーバーの起動 または アプリ本体の起動
        if (File.Exists(exePath))
        {
            try
            {
                if (launchAfter)
                {
                    Process.Start(new ProcessStartInfo(exePath) { WorkingDirectory = targetDir, UseShellExecute = true });
                }
                else
                {
                    Process.Start(new ProcessStartInfo(exePath, "--server") { WorkingDirectory = targetDir, UseShellExecute = true });
                }
            }
            catch { }
        }
    }

    private static void CleanupOldShortcuts(string dir)
    {
        try
        {
            foreach (string f in Directory.GetFiles(dir, "TabCraft*.lnk"))
            {
                try { File.Delete(f); } catch { }
            }
        }
        catch { }
    }

    public static void PerformUninstall(string targetDir)
    {
        StopRunningTabCraftProcesses(targetDir);
        try
        {
            CleanupOldShortcuts(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
            CleanupOldShortcuts(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs"));

            Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\TabCraft", false);
            using (RegistryKey runKey = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
            {
                if (runKey != null) runKey.DeleteValue("TabCraftCloudSync", false);
            }

            if (!string.IsNullOrEmpty(targetDir) && Directory.Exists(targetDir))
            {
                string selfExe = Path.GetFullPath(Application.ExecutablePath);
                foreach (string f in Directory.GetFiles(targetDir, "*", SearchOption.AllDirectories))
                {
                    if (string.Equals(Path.GetFullPath(f), selfExe, StringComparison.OrdinalIgnoreCase))
                        continue;
                    try { File.Delete(f); } catch { }
                }
            }
        }
        catch { }
    }

    private static void ExtractZipOverwrite(string zipPath, string destDir)
    {
        using (ZipArchive archive = ZipFile.OpenRead(zipPath))
        {
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                string fullPath = Path.GetFullPath(Path.Combine(destDir, entry.FullName));
                if (!fullPath.StartsWith(Path.GetFullPath(destDir), StringComparison.OrdinalIgnoreCase))
                    continue;
                if (string.IsNullOrEmpty(entry.Name))
                {
                    Directory.CreateDirectory(fullPath);
                    continue;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(fullPath));
                ExtractEntrySafe(entry, fullPath, destDir);
            }
        }
    }

    private static void ExtractEntrySafe(ZipArchiveEntry entry, string fullPath, string destDir)
    {
        Exception lastEx = null;
        for (int attempt = 0; attempt < 8; attempt++)
        {
            try
            {
                entry.ExtractToFile(fullPath, true);
                return;
            }
            catch (Exception ex)
            {
                lastEx = ex;
                StopRunningTabCraftProcesses(destDir);
                // 万一プロセス終了直後でハンドル解放待ちの場合、既存ファイルを .old_* にリネーム退避して即座に書き込み可能にする
                if (File.Exists(fullPath))
                {
                    try
                    {
                        string backup = fullPath + ".old_" + Guid.NewGuid().ToString("N");
                        File.Move(fullPath, backup);
                    }
                    catch { }
                }
                Thread.Sleep(250);
            }
        }
        if (lastEx != null) throw lastEx;
    }

    private static void CopyDirectoryRecursive(string srcDir, string dstDir)
    {
        Directory.CreateDirectory(dstDir);
        foreach (string file in Directory.GetFiles(srcDir))
        {
            string name = Path.GetFileName(file);
            if (name.EndsWith(".pdb", StringComparison.OrdinalIgnoreCase) ||
                name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                continue;
            try
            {
                File.Copy(file, Path.Combine(dstDir, name), true);
            }
            catch { }
        }
        foreach (string dir in Directory.GetDirectories(srcDir))
        {
            string dirName = Path.GetFileName(dir);
            if (dirName.Equals("desktop", StringComparison.OrdinalIgnoreCase) ||
                dirName.Equals(".git", StringComparison.OrdinalIgnoreCase) ||
                dirName.Equals("node_modules", StringComparison.OrdinalIgnoreCase))
                continue;
            CopyDirectoryRecursive(dir, Path.Combine(dstDir, dirName));
        }
    }

    private static void CreateShortcut(string shortcutPath, string targetPath, string workDir, string iconPath, string description)
    {
        try
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = targetPath;
            shortcut.WorkingDirectory = workDir;
            shortcut.IconLocation = iconPath + ",0";
            shortcut.Description = description;
            shortcut.Save();
        }
        catch { }
    }

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        foreach (string a in args)
        {
            if (string.Equals(a, "/silent", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(a, "-silent", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    PerformInstall(DefaultInstallDir, true, true, false);
                    return 0;
                }
                catch
                {
                    return 1;
                }
            }
            if (string.Equals(a, "/uninstall", StringComparison.OrdinalIgnoreCase))
            {
                PerformUninstall(DefaultInstallDir);
                MessageBox.Show("TabCraft をアンインストールしました。", "TabCraft", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
        }

        Application.Run(new TabCraftInstaller());
        return 0;
    }
}
