using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class TabCraftLauncher
{
    private const int DEFAULT_PORT = 49188;
    private static string appRoot;
    private static TcpListener listener;
    private static volatile bool running = true;
    private static readonly object storeLock = new object();

    private static string CloudStoreDir
    {
        get
        {
            string d = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "TabCraft",
                "CloudStore"
            );
            Directory.CreateDirectory(d);
            return d;
        }
    }

    private static string CloudStoreFile
    {
        get { return Path.Combine(CloudStoreDir, "cloud-store.json"); }
    }

    [STAThread]
    static void Main(string[] args)
    {
        appRoot = AppDomain.CurrentDomain.BaseDirectory;
        if (!File.Exists(Path.Combine(appRoot, "index.html")))
        {
            string parent = Path.GetFullPath(Path.Combine(appRoot, ".."));
            if (File.Exists(Path.Combine(parent, "index.html")))
            {
                appRoot = parent;
            }
        }

        bool serverOnly = false;
        foreach (string a in args)
        {
            if (string.Equals(a, "--server", StringComparison.OrdinalIgnoreCase))
                serverOnly = true;
        }

        int port = DEFAULT_PORT;
        bool startedServer = StartLocalServer(ref port);

        if (serverOnly)
        {
            if (!startedServer) return;
            // バックグラウンド同期サーバーとして常駐（ブラウザ版とアプリ版のクラウドを常時リアルタイム同期）
            while (running)
            {
                Thread.Sleep(5000);
            }
            return;
        }

        // もしこのプロセスがサーバーを起動した場合は、ウィンドウを閉じた後もブラウザと同期できるようバックグラウンドサーバープロセスを起動しておく
        if (startedServer)
        {
            // このプロセス自身でサーバーを維持しつつウィンドウを開く
        }
        else
        {
            // すでにバックグラウンドサーバーが稼働中
        }

        string url = "http://127.0.0.1:" + port + "/?desktop=1&t=" + (DateTime.UtcNow.Ticks / 10000000L);
        string browserExe = FindAppHostBrowser();
        string profileDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "TabCraft",
            "AppProfile"
        );
        Directory.CreateDirectory(profileDir);

        // 画面の作業領域に合わせて見やすいウィンドウサイズと中央配置を計算
        Rectangle workArea = Screen.PrimaryScreen.WorkingArea;
        int winW = Math.Max(1220, Math.Min(1720, (int)(workArea.Width * 0.94)));
        int winH = Math.Max(780, Math.Min(1040, (int)(workArea.Height * 0.94)));
        int winX = workArea.Left + Math.Max(0, (workArea.Width - winW) / 2);
        int winY = workArea.Top + Math.Max(0, (workArea.Height - winH) / 2);

        Process appProc = null;
        if (!string.IsNullOrEmpty(browserExe))
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = browserExe;
            psi.Arguments = string.Format(
                "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size={2},{3} --window-position={4},{5} --no-first-run --no-default-browser-check --disable-features=Translate",
                url,
                profileDir,
                winW,
                winH,
                winX,
                winY
            );
            psi.UseShellExecute = false;
            try
            {
                appProc = Process.Start(psi);
            }
            catch
            {
                appProc = null;
            }
        }

        if (appProc == null)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("TabCraft の起動に失敗しました:\n" + ex.Message, "TabCraft", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
        }

        // このプロセスがサーバーを保持している場合は、ブラウザ版とも常時同期できるようバックグラウンドで維持する
        if (startedServer)
        {
            while (running)
            {
                Thread.Sleep(5000);
            }
        }
    }

    static string FindAppHostBrowser()
    {
        string[] candidates = new string[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe")
        };
        foreach (string c in candidates)
        {
            if (!string.IsNullOrEmpty(c) && File.Exists(c)) return c;
        }
        return null;
    }

    static bool StartLocalServer(ref int port)
    {
        try
        {
            listener = new TcpListener(IPAddress.Loopback, port);
            listener.Start();
        }
        catch
        {
            return false;
        }

        Thread serverThread = new Thread(() =>
        {
            while (running)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch
                {
                    if (!running) break;
                }
            }
        });
        serverThread.IsBackground = true;
        serverThread.Start();
        return true;
    }

    static void HandleClient(object obj)
    {
        using (TcpClient client = (TcpClient)obj)
        {
            try
            {
                client.ReceiveTimeout = 8000;
                client.SendTimeout = 8000;
                using (NetworkStream ns = client.GetStream())
                {
                    // リクエストヘッダとボディをバイト単位で読み取る（最大10MB上限でメモリ枯渇攻撃を防止）
                    const int MAX_BODY_BYTES = 10 * 1024 * 1024;
                    MemoryStream ms = new MemoryStream();
                    byte[] buf = new byte[8192];
                    int headerEnd = -1;
                    int contentLen = 0;
                    string reqMethod = "GET";
                    string rawPath = "/";
                    string reqOrigin = "";
                    string clientToken = "";

                    while (true)
                    {
                        int r = ns.Read(buf, 0, buf.Length);
                        if (r <= 0) break;
                        ms.Write(buf, 0, r);
                        if (ms.Length > MAX_BODY_BYTES + 16384)
                        {
                            byte[] tooLarge = Encoding.UTF8.GetBytes("{\"error\":\"Payload Too Large\"}");
                            WriteCorsHeader(ns, "413 Payload Too Large", "application/json; charset=utf-8", tooLarge.Length, null, reqOrigin);
                            ns.Write(tooLarge, 0, tooLarge.Length);
                            return;
                        }
                        byte[] cur = ms.ToArray();
                        if (headerEnd < 0)
                        {
                            headerEnd = FindHeaderEnd(cur);
                            if (headerEnd >= 0)
                            {
                                string hdrText = Encoding.UTF8.GetString(cur, 0, headerEnd);
                                string[] lines = hdrText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                                if (lines.Length > 0)
                                {
                                    string[] p = lines[0].Split(' ');
                                    if (p.Length >= 2)
                                    {
                                        reqMethod = p[0].ToUpperInvariant();
                                        rawPath = p[1];
                                    }
                                }
                                foreach (string ln in lines)
                                {
                                    if (ln.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                                    {
                                        int.TryParse(ln.Substring(15).Trim(), out contentLen);
                                    }
                                    else if (ln.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))
                                    {
                                        reqOrigin = ln.Substring(7).Trim();
                                    }
                                    else if (ln.StartsWith("X-TabCraft-Client:", StringComparison.OrdinalIgnoreCase))
                                    {
                                        clientToken = ln.Substring(18).Trim();
                                    }
                                }
                                if (contentLen < 0 || contentLen > MAX_BODY_BYTES)
                                {
                                    byte[] tooLarge = Encoding.UTF8.GetBytes("{\"error\":\"Payload Too Large\"}");
                                    WriteCorsHeader(ns, "413 Payload Too Large", "application/json; charset=utf-8", tooLarge.Length, null, reqOrigin);
                                    ns.Write(tooLarge, 0, tooLarge.Length);
                                    return;
                                }
                            }
                        }
                        if (headerEnd >= 0 && cur.Length >= headerEnd + 4 + contentLen)
                        {
                            break;
                        }
                    }

                    int qIdx = rawPath.IndexOf('?');
                    if (qIdx >= 0) rawPath = rawPath.Substring(0, qIdx);
                    rawPath = Uri.UnescapeDataString(rawPath);

                    // 外部の無関係な悪意あるWebサイトからのクロスオリジンアクセスを遮断
                    if (!IsTrustedOrigin(reqOrigin))
                    {
                        byte[] forbid = Encoding.UTF8.GetBytes("{\"error\":\"Forbidden Origin\"}");
                        WriteCorsHeader(ns, "403 Forbidden", "application/json; charset=utf-8", forbid.Length, null, "");
                        ns.Write(forbid, 0, forbid.Length);
                        return;
                    }

                    // CORS プリフライト対応（許可されたローカル/TabCraftオリジンのみ）
                    if (reqMethod == "OPTIONS")
                    {
                        WriteCorsHeader(ns, "204 No Content", "text/plain", 0, null, reqOrigin);
                        return;
                    }

                    // インストーラー・アンインストーラーからの安全な停止リクエスト (/api/shutdown)
                    // POST かつブラウザ Origin ヘッダが無いローカルプロセスからの通信のみ許可
                    if (rawPath.Equals("/api/shutdown", StringComparison.OrdinalIgnoreCase) && reqMethod == "POST" && string.IsNullOrEmpty(reqOrigin))
                    {
                        byte[] okBytes = Encoding.UTF8.GetBytes("{\"ok\":true}");
                        WriteCorsHeader(ns, "200 OK", "application/json; charset=utf-8", okBytes.Length, null, reqOrigin);
                        ns.Write(okBytes, 0, okBytes.Length);
                        ns.Flush();
                        running = false;
                        try { if (listener != null) listener.Stop(); } catch { }
                        ThreadPool.QueueUserWorkItem(_ =>
                        {
                            Thread.Sleep(100);
                            Environment.Exit(0);
                        });
                        return;
                    }

                    // クラウド同期APIエンドポイント (/api/cloud)
                    if (rawPath.Equals("/api/cloud", StringComparison.OrdinalIgnoreCase))
                    {
                        // カスタムヘッダ X-TabCraft-Client: 1 を必須化（<script>/<img>/<form> 等の単純リクエストを完全遮断）
                        if (clientToken != "1")
                        {
                            byte[] badReq = Encoding.UTF8.GetBytes("{\"error\":\"Missing client header\"}");
                            WriteCorsHeader(ns, "403 Forbidden", "application/json; charset=utf-8", badReq.Length, null, reqOrigin);
                            ns.Write(badReq, 0, badReq.Length);
                            return;
                        }
                        if (reqMethod == "GET")
                        {
                            byte[] jsonBytes = ReadCloudStoreBytes();
                            WriteCorsHeader(ns, "200 OK", "application/json; charset=utf-8", jsonBytes.Length, null, reqOrigin);
                            ns.Write(jsonBytes, 0, jsonBytes.Length);
                            return;
                        }
                        else if (reqMethod == "POST")
                        {
                            byte[] allBytes = ms.ToArray();
                            int bodyOffset = headerEnd + 4;
                            int bodyCount = Math.Max(0, Math.Min(contentLen, allBytes.Length - bodyOffset));
                            string bodyJson = bodyCount > 0 ? Encoding.UTF8.GetString(allBytes, bodyOffset, bodyCount) : "{}";
                            if (!bodyJson.TrimStart().StartsWith("{"))
                            {
                                byte[] badJson = Encoding.UTF8.GetBytes("{\"error\":\"Invalid JSON payload\"}");
                                WriteCorsHeader(ns, "400 Bad Request", "application/json; charset=utf-8", badJson.Length, null, reqOrigin);
                                ns.Write(badJson, 0, badJson.Length);
                                return;
                            }
                            byte[] savedBytes = SaveCloudStoreBytes(bodyJson);
                            WriteCorsHeader(ns, "200 OK", "application/json; charset=utf-8", savedBytes.Length, null, reqOrigin);
                            ns.Write(savedBytes, 0, savedBytes.Length);
                            return;
                        }
                    }

                    if (rawPath == "/" || string.IsNullOrEmpty(rawPath))
                        rawPath = "/index.html";

                    string rel = rawPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                    if (rel.StartsWith("src" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("desktop" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("scripts" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("node_modules" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith(".", StringComparison.OrdinalIgnoreCase) ||
                        rel.Equals("package.json", StringComparison.OrdinalIgnoreCase) ||
                        rel.Equals("package-lock.json", StringComparison.OrdinalIgnoreCase) ||
                        rel.Equals("vite.config.js", StringComparison.OrdinalIgnoreCase))
                    {
                        byte[] notFound = Encoding.UTF8.GetBytes("404 Not Found");
                        WriteCorsHeader(ns, "404 Not Found", "text/plain; charset=utf-8", notFound.Length, null, reqOrigin);
                        ns.Write(notFound, 0, notFound.Length);
                        return;
                    }
                    string fullPath = Path.GetFullPath(Path.Combine(appRoot, rel));

                    if (!fullPath.StartsWith(Path.GetFullPath(appRoot), StringComparison.OrdinalIgnoreCase))
                    {
                        byte[] notFound = Encoding.UTF8.GetBytes("404 Not Found");
                        WriteCorsHeader(ns, "404 Not Found", "text/plain; charset=utf-8", notFound.Length, null, reqOrigin);
                        ns.Write(notFound, 0, notFound.Length);
                        return;
                    }

                    // 開発フォルダにより新しいアセットが存在する場合は自動的に最新ファイルを同期・配信
                    string devRoot = @"C:\Users\mathl\.gemini\antigravity\scratch\tabcraft";
                    if (Directory.Exists(devRoot) && !rel.StartsWith("cloud-data", StringComparison.OrdinalIgnoreCase))
                    {
                        string devPath = Path.GetFullPath(Path.Combine(devRoot, rel));
                        if (devPath.StartsWith(Path.GetFullPath(devRoot), StringComparison.OrdinalIgnoreCase) && File.Exists(devPath))
                        {
                            if (!File.Exists(fullPath) || File.GetLastWriteTimeUtc(devPath) > File.GetLastWriteTimeUtc(fullPath))
                            {
                                try
                                {
                                    Directory.CreateDirectory(Path.GetDirectoryName(fullPath));
                                    File.Copy(devPath, fullPath, true);
                                }
                                catch
                                {
                                    fullPath = devPath;
                                }
                            }
                        }
                    }

                    if (!File.Exists(fullPath))
                    {
                        byte[] notFound = Encoding.UTF8.GetBytes("404 Not Found");
                        WriteCorsHeader(ns, "404 Not Found", "text/plain; charset=utf-8", notFound.Length, null, reqOrigin);
                        ns.Write(notFound, 0, notFound.Length);
                        return;
                    }

                    byte[] body = File.ReadAllBytes(fullPath);
                    string mime = GetMimeType(fullPath);
                    string extraHeader = null;
                    if (fullPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || fullPath.EndsWith(".bat", StringComparison.OrdinalIgnoreCase))
                    {
                        extraHeader = "Content-Disposition: attachment; filename=\"" + Path.GetFileName(fullPath) + "\"\r\n";
                    }
                    WriteCorsHeader(ns, "200 OK", mime, body.Length, extraHeader, reqOrigin);
                    ns.Write(body, 0, body.Length);
                }
            }
            catch { }
        }
    }

    static int FindHeaderEnd(byte[] data)
    {
        for (int i = 0; i <= data.Length - 4; i++)
        {
            if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                return i;
        }
        return -1;
    }

    static byte[] ReadCloudStoreBytes()
    {
        lock (storeLock)
        {
            if (File.Exists(CloudStoreFile))
            {
                try { return File.ReadAllBytes(CloudStoreFile); } catch { }
            }
            return Encoding.UTF8.GetBytes("{\"items\":{},\"deleted\":{},\"activeScore\":null,\"activeUpdatedAt\":0}");
        }
    }

    static byte[] SaveCloudStoreBytes(string json)
    {
        lock (storeLock)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(json);
            try
            {
                File.WriteAllBytes(CloudStoreFile, bytes);
                // 公開用・開発用ソースフォルダ（desktop\TabCraftLauncher.cs が存在する場所）には個人データを書き出さず、
                // ユーザー専用フォルダ (%LOCALAPPDATA%\Programs\TabCraft) のみにミラーを保存する
                if (!File.Exists(Path.Combine(appRoot, "desktop", "TabCraftLauncher.cs")))
                {
                    WriteJsMirror(appRoot, json);
                }
                string instDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "TabCraft");
                if (Directory.Exists(instDir) && !File.Exists(Path.Combine(instDir, "desktop", "TabCraftLauncher.cs")))
                {
                    WriteJsMirror(instDir, json);
                }
            }
            catch { }
            return bytes;
        }
    }

    static void WriteJsMirror(string rootDir, string json)
    {
        try
        {
            string syncDir = Path.Combine(rootDir, "cloud-data");
            Directory.CreateDirectory(syncDir);
            string jsContent = "window.__TABCRAFT_SHARED_CLOUD__ = " + json + ";\n";
            File.WriteAllText(Path.Combine(syncDir, "cloud-sync.js"), jsContent, Encoding.UTF8);
        }
        catch { }
    }

    static bool IsTrustedOrigin(string origin)
    {
        if (string.IsNullOrEmpty(origin)) return true;
        if (origin.Equals("null", StringComparison.OrdinalIgnoreCase)) return true; // file://
        if (origin.StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase)) return true;
        if (origin.StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase)) return true;
        if (origin.StartsWith("https://127.0.0.1", StringComparison.OrdinalIgnoreCase)) return true;
        if (origin.StartsWith("https://localhost", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    static void WriteCorsHeader(Stream s, string status, string mime, int len, string extra, string reqOrigin)
    {
        string allowOrigin = IsTrustedOrigin(reqOrigin) && !string.IsNullOrEmpty(reqOrigin)
            ? reqOrigin
            : "http://127.0.0.1:49188";
        string hdr = "HTTP/1.1 " + status + "\r\n" +
                     "Content-Type: " + mime + "\r\n" +
                     "Content-Length: " + len + "\r\n" +
                     "Cache-Control: no-store, no-cache, must-revalidate\r\n" +
                     "X-Content-Type-Options: nosniff\r\n" +
                     "X-Frame-Options: SAMEORIGIN\r\n" +
                     "Access-Control-Allow-Origin: " + allowOrigin + "\r\n" +
                     "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                     "Access-Control-Allow-Headers: Content-Type, X-TabCraft-Client\r\n" +
                     "Access-Control-Allow-Private-Network: true\r\n" +
                     (extra ?? "") +
                     "Connection: close\r\n\r\n";
        byte[] b = Encoding.ASCII.GetBytes(hdr);
        s.Write(b, 0, b.Length);
    }

    static string GetMimeType(string path)
    {
        string ext = Path.GetExtension(path).ToLowerInvariant();
        switch (ext)
        {
            case ".html": return "text/html; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".js": return "application/javascript; charset=utf-8";
            case ".json": return "application/json; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".ico": return "image/x-icon";
            case ".exe": return "application/octet-stream";
            default: return "application/octet-stream";
        }
    }
}
