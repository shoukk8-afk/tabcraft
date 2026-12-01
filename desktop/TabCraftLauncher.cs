using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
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

    private static string AuthDbFile
    {
        get { return Path.Combine(CloudStoreDir, "auth-db.json"); }
    }

    private static readonly object authDbLock = new object();
    private static readonly Regex LoginIdRegex = new Regex("^[a-zA-Z0-9_.\\-@]{3,64}$", RegexOptions.Compiled);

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
                    string rawQuery = "";
                    string reqOrigin = "";
                    string clientToken = "";
                    string authHeader = "";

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
                                    else if (ln.StartsWith("Authorization:", StringComparison.OrdinalIgnoreCase))
                                    {
                                        authHeader = ln.Substring(14).Trim();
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
                    if (qIdx >= 0)
                    {
                        rawQuery = rawPath.Substring(qIdx + 1);
                        rawPath = rawPath.Substring(0, qIdx);
                    }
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

                    // 認証・ユーザー別楽譜DB API (/api/health, /api/auth/*, /api/scores*)
                    if (rawPath.Equals("/api/health", StringComparison.OrdinalIgnoreCase) ||
                        rawPath.StartsWith("/api/auth/", StringComparison.OrdinalIgnoreCase) ||
                        rawPath.Equals("/api/scores", StringComparison.OrdinalIgnoreCase) ||
                        rawPath.StartsWith("/api/scores/", StringComparison.OrdinalIgnoreCase))
                    {
                        byte[] allBytes = ms.ToArray();
                        int bodyOffset = headerEnd + 4;
                        int bodyCount = Math.Max(0, Math.Min(contentLen, allBytes.Length - bodyOffset));
                        string bodyText = bodyCount > 0 ? Encoding.UTF8.GetString(allBytes, bodyOffset, bodyCount) : "";
                        HandleAuthDbApi(ns, reqMethod, rawPath, rawQuery, bodyText, authHeader, reqOrigin);
                        return;
                    }

                    if (rawPath == "/" || string.IsNullOrEmpty(rawPath))
                        rawPath = "/index.html";

                    string rel = rawPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                    if (rel.StartsWith("src" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("api" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("desktop" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("scripts" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("node_modules" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith(".", StringComparison.OrdinalIgnoreCase) ||
                        rel.Equals("package.json", StringComparison.OrdinalIgnoreCase) ||
                        rel.Equals("package-lock.json", StringComparison.OrdinalIgnoreCase) ||
                        rel.Equals("vercel.json", StringComparison.OrdinalIgnoreCase) ||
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
                     "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n" +
                     "Access-Control-Allow-Headers: Content-Type, Authorization, X-TabCraft-Client\r\n" +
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

    static JavaScriptSerializer NewJsonSerializer()
    {
        JavaScriptSerializer js = new JavaScriptSerializer();
        js.MaxJsonLength = 20 * 1024 * 1024;
        return js;
    }

    static void SendJsonResponse(Stream s, string status, object payload, string reqOrigin)
    {
        string json = NewJsonSerializer().Serialize(payload);
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        WriteCorsHeader(s, status, "application/json; charset=utf-8", bytes.Length, null, reqOrigin);
        s.Write(bytes, 0, bytes.Length);
    }

    static Dictionary<string, object> LoadAuthDb()
    {
        Dictionary<string, object> db = null;
        if (File.Exists(AuthDbFile))
        {
            try
            {
                string raw = File.ReadAllText(AuthDbFile, Encoding.UTF8);
                db = NewJsonSerializer().Deserialize<Dictionary<string, object>>(raw);
            }
            catch { db = null; }
        }
        if (db == null) db = new Dictionary<string, object>();
        if (!db.ContainsKey("users") || !(db["users"] is Dictionary<string, object>))
            db["users"] = new Dictionary<string, object>();
        if (!db.ContainsKey("scores") || !(db["scores"] is Dictionary<string, object>))
            db["scores"] = new Dictionary<string, object>();
        if (!db.ContainsKey("authSecret") || !(db["authSecret"] is string) || ((string)db["authSecret"]).Length < 32)
        {
            byte[] rnd = new byte[32];
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(rnd);
            db["authSecret"] = BitConverter.ToString(rnd).Replace("-", "").ToLowerInvariant();
            SaveAuthDb(db);
        }
        return db;
    }

    static void SaveAuthDb(Dictionary<string, object> db)
    {
        string json = NewJsonSerializer().Serialize(db);
        string tmp = AuthDbFile + ".tmp";
        File.WriteAllText(tmp, json, Encoding.UTF8);
        if (File.Exists(AuthDbFile)) File.Delete(AuthDbFile);
        File.Move(tmp, AuthDbFile);
    }

    static byte[] Pbkdf2Sha256(string password, byte[] salt, int iterations, int length)
    {
        byte[] passBytes = Encoding.UTF8.GetBytes(password);
        using (HMACSHA256 hmac = new HMACSHA256(passBytes))
        {
            byte[] result = new byte[length];
            int blockCount = (length + 31) / 32;
            int offset = 0;
            for (int block = 1; block <= blockCount; block++)
            {
                byte[] input = new byte[salt.Length + 4];
                Buffer.BlockCopy(salt, 0, input, 0, salt.Length);
                input[salt.Length] = (byte)(block >> 24);
                input[salt.Length + 1] = (byte)(block >> 16);
                input[salt.Length + 2] = (byte)(block >> 8);
                input[salt.Length + 3] = (byte)block;
                byte[] u = hmac.ComputeHash(input);
                byte[] t = (byte[])u.Clone();
                for (int i = 1; i < iterations; i++)
                {
                    u = hmac.ComputeHash(u);
                    for (int j = 0; j < t.Length; j++) t[j] ^= u[j];
                }
                int copyLen = Math.Min(32, length - offset);
                Buffer.BlockCopy(t, 0, result, offset, copyLen);
                offset += copyLen;
            }
            return result;
        }
    }

    static string HashPassword(string password)
    {
        byte[] salt = new byte[16];
        using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(salt);
        string saltHex = BitConverter.ToString(salt).Replace("-", "").ToLowerInvariant();
        byte[] derived = Pbkdf2Sha256(password, Encoding.UTF8.GetBytes(saltHex), 100000, 32);
        string hashHex = BitConverter.ToString(derived).Replace("-", "").ToLowerInvariant();
        return "pbkdf2_sha256$100000$" + saltHex + "$" + hashHex;
    }

    static bool VerifyPassword(string password, string stored)
    {
        if (string.IsNullOrEmpty(stored)) return false;
        string[] parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != "pbkdf2_sha256") return false;
        int iter;
        if (!int.TryParse(parts[1], out iter) || iter <= 0) return false;
        byte[] actual = Pbkdf2Sha256(password, Encoding.UTF8.GetBytes(parts[2]), iter, 32);
        string actualHex = BitConverter.ToString(actual).Replace("-", "").ToLowerInvariant();
        if (actualHex.Length != parts[3].Length) return false;
        int diff = 0;
        for (int i = 0; i < actualHex.Length; i++) diff |= actualHex[i] ^ parts[3][i];
        return diff == 0;
    }

    static string Base64UrlEncode(byte[] bytes)
    {
        return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    static byte[] Base64UrlDecode(string s)
    {
        string padded = s.Replace('-', '+').Replace('_', '/');
        int mod = padded.Length % 4;
        if (mod > 0) padded += new string('=', 4 - mod);
        return Convert.FromBase64String(padded);
    }

    static long NowUnixSeconds()
    {
        return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
    }

    static long NowUnixMillis()
    {
        return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    }

    static string SignJwt(string loginId, string secret)
    {
        long now = NowUnixSeconds();
        JavaScriptSerializer js = NewJsonSerializer();
        string hdr = Base64UrlEncode(Encoding.UTF8.GetBytes("{\"alg\":\"HS256\",\"typ\":\"JWT\"}"));
        Dictionary<string, object> payload = new Dictionary<string, object>();
        payload["sub"] = loginId;
        payload["iat"] = now;
        payload["exp"] = now + (30L * 86400L);
        string body = Base64UrlEncode(Encoding.UTF8.GetBytes(js.Serialize(payload)));
        string data = hdr + "." + body;
        using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret)))
        {
            string sig = Base64UrlEncode(hmac.ComputeHash(Encoding.UTF8.GetBytes(data)));
            return data + "." + sig;
        }
    }

    static string VerifyJwt(string token, string secret)
    {
        if (string.IsNullOrEmpty(token)) return null;
        string[] parts = token.Split('.');
        if (parts.Length != 3) return null;
        string data = parts[0] + "." + parts[1];
        string expectedSig;
        using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret)))
        {
            expectedSig = Base64UrlEncode(hmac.ComputeHash(Encoding.UTF8.GetBytes(data)));
        }
        if (parts[2].Length != expectedSig.Length) return null;
        int diff = 0;
        for (int i = 0; i < parts[2].Length; i++) diff |= parts[2][i] ^ expectedSig[i];
        if (diff != 0) return null;
        try
        {
            string json = Encoding.UTF8.GetString(Base64UrlDecode(parts[1]));
            Dictionary<string, object> payload = NewJsonSerializer().Deserialize<Dictionary<string, object>>(json);
            if (payload == null || !payload.ContainsKey("sub")) return null;
            if (payload.ContainsKey("exp"))
            {
                long exp = Convert.ToInt64(payload["exp"]);
                if (exp < NowUnixSeconds()) return null;
            }
            return payload["sub"] as string;
        }
        catch { return null; }
    }

    static Dictionary<string, object> NormalizeUserStore(object raw)
    {
        Dictionary<string, object> res = new Dictionary<string, object>();
        Dictionary<string, object> src = raw as Dictionary<string, object>;
        res["items"] = (src != null && src.ContainsKey("items") && src["items"] is Dictionary<string, object>)
            ? new Dictionary<string, object>((Dictionary<string, object>)src["items"])
            : new Dictionary<string, object>();
        res["deleted"] = (src != null && src.ContainsKey("deleted") && src["deleted"] is Dictionary<string, object>)
            ? new Dictionary<string, object>((Dictionary<string, object>)src["deleted"])
            : new Dictionary<string, object>();
        res["activeScore"] = (src != null && src.ContainsKey("activeScore")) ? src["activeScore"] : null;
        res["activeUpdatedAt"] = (src != null && src.ContainsKey("activeUpdatedAt") && src["activeUpdatedAt"] != null)
            ? Convert.ToInt64(src["activeUpdatedAt"])
            : 0L;
        return res;
    }

    static string AuthenticateRequest(Dictionary<string, object> db, string authHeader)
    {
        if (string.IsNullOrEmpty(authHeader) || !authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            return null;
        string token = authHeader.Substring(7).Trim();
        string secret = db["authSecret"] as string;
        string loginId = VerifyJwt(token, secret);
        if (string.IsNullOrEmpty(loginId)) return null;
        Dictionary<string, object> users = (Dictionary<string, object>)db["users"];
        return users.ContainsKey(loginId) ? loginId : null;
    }

    static void HandleAuthDbApi(Stream ns, string reqMethod, string rawPath, string rawQuery, string bodyText, string authHeader, string reqOrigin)
    {
        if (rawPath.Equals("/api/health", StringComparison.OrdinalIgnoreCase))
        {
            if (reqMethod != "GET")
            {
                SendJsonResponse(ns, "405 Method Not Allowed", new { ok = false, error = "METHOD_NOT_ALLOWED", message = "Method not allowed" }, reqOrigin);
                return;
            }
            SendJsonResponse(ns, "200 OK", new { ok = true, storage = "desktop", persistent = true, version = "1.0" }, reqOrigin);
            return;
        }

        if (rawPath.Equals("/api/auth/logout", StringComparison.OrdinalIgnoreCase))
        {
            if (reqMethod != "POST")
            {
                SendJsonResponse(ns, "405 Method Not Allowed", new { ok = false, error = "METHOD_NOT_ALLOWED", message = "Method not allowed" }, reqOrigin);
                return;
            }
            SendJsonResponse(ns, "200 OK", new { ok = true }, reqOrigin);
            return;
        }

        JavaScriptSerializer js = NewJsonSerializer();

        if (rawPath.Equals("/api/auth/register", StringComparison.OrdinalIgnoreCase) ||
            rawPath.Equals("/api/auth/login", StringComparison.OrdinalIgnoreCase))
        {
            if (reqMethod != "POST")
            {
                SendJsonResponse(ns, "405 Method Not Allowed", new { ok = false, error = "METHOD_NOT_ALLOWED", message = "Method not allowed" }, reqOrigin);
                return;
            }
            Dictionary<string, object> body = null;
            try { body = string.IsNullOrEmpty(bodyText) ? new Dictionary<string, object>() : js.Deserialize<Dictionary<string, object>>(bodyText); }
            catch { body = null; }
            if (body == null)
            {
                SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Invalid JSON request body" }, reqOrigin);
                return;
            }
            string rawId = body.ContainsKey("loginId") ? (body["loginId"] as string) : null;
            string password = body.ContainsKey("password") ? (body["password"] as string) : null;
            string loginId = rawId != null ? rawId.Trim() : "";
            if (!LoginIdRegex.IsMatch(loginId) || string.IsNullOrEmpty(password) || password.Length < 6 || password.Length > 128)
            {
                SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Valid Login ID and password (6-128 chars) are required" }, reqOrigin);
                return;
            }
            loginId = loginId.ToLowerInvariant();

            lock (authDbLock)
            {
                Dictionary<string, object> db = LoadAuthDb();
                Dictionary<string, object> users = (Dictionary<string, object>)db["users"];
                string secret = (string)db["authSecret"];

                if (rawPath.EndsWith("/register", StringComparison.OrdinalIgnoreCase))
                {
                    if (users.ContainsKey(loginId))
                    {
                        SendJsonResponse(ns, "409 Conflict", new { ok = false, error = "USER_EXISTS", message = "An account with this Login ID already exists" }, reqOrigin);
                        return;
                    }
                    long createdAt = NowUnixMillis();
                    Dictionary<string, object> newUser = new Dictionary<string, object>();
                    newUser["loginId"] = loginId;
                    newUser["passwordHash"] = HashPassword(password);
                    newUser["createdAt"] = createdAt;
                    users[loginId] = newUser;
                    SaveAuthDb(db);
                    string token = SignJwt(loginId, secret);
                    SendJsonResponse(ns, "201 Created", new { ok = true, token = token, user = new { loginId = loginId, createdAt = createdAt } }, reqOrigin);
                    return;
                }
                else
                {
                    if (!users.ContainsKey(loginId))
                    {
                        SendJsonResponse(ns, "401 Unauthorized", new { ok = false, error = "INVALID_CREDENTIALS", message = "Invalid Login ID or password" }, reqOrigin);
                        return;
                    }
                    Dictionary<string, object> user = users[loginId] as Dictionary<string, object>;
                    string storedHash = user != null && user.ContainsKey("passwordHash") ? (user["passwordHash"] as string) : "";
                    if (!VerifyPassword(password, storedHash))
                    {
                        SendJsonResponse(ns, "401 Unauthorized", new { ok = false, error = "INVALID_CREDENTIALS", message = "Invalid Login ID or password" }, reqOrigin);
                        return;
                    }
                    long createdAt = user != null && user.ContainsKey("createdAt") ? Convert.ToInt64(user["createdAt"]) : 0L;
                    string token = SignJwt(loginId, secret);
                    SendJsonResponse(ns, "200 OK", new { ok = true, token = token, user = new { loginId = loginId, createdAt = createdAt } }, reqOrigin);
                    return;
                }
            }
        }

        lock (authDbLock)
        {
            Dictionary<string, object> db = LoadAuthDb();
            string loginId = AuthenticateRequest(db, authHeader);
            if (string.IsNullOrEmpty(loginId))
            {
                SendJsonResponse(ns, "401 Unauthorized", new { ok = false, error = "UNAUTHORIZED", message = "Invalid or expired authentication token" }, reqOrigin);
                return;
            }

            if (rawPath.Equals("/api/auth/me", StringComparison.OrdinalIgnoreCase))
            {
                Dictionary<string, object> users = (Dictionary<string, object>)db["users"];
                Dictionary<string, object> user = users[loginId] as Dictionary<string, object>;
                long createdAt = user != null && user.ContainsKey("createdAt") ? Convert.ToInt64(user["createdAt"]) : 0L;
                SendJsonResponse(ns, "200 OK", new { ok = true, user = new { loginId = loginId, createdAt = createdAt } }, reqOrigin);
                return;
            }

            Dictionary<string, object> allScores = (Dictionary<string, object>)db["scores"];
            Dictionary<string, object> store = NormalizeUserStore(allScores.ContainsKey(loginId) ? allScores[loginId] : null);
            Dictionary<string, object> items = (Dictionary<string, object>)store["items"];
            Dictionary<string, object> deleted = (Dictionary<string, object>)store["deleted"];

            if (rawPath.Equals("/api/scores", StringComparison.OrdinalIgnoreCase))
            {
                if (reqMethod == "GET")
                {
                    SendJsonResponse(ns, "200 OK", new { ok = true, items = items, deleted = deleted, activeScore = store["activeScore"], activeUpdatedAt = store["activeUpdatedAt"] }, reqOrigin);
                    return;
                }
                if (reqMethod == "PUT")
                {
                    Dictionary<string, object> incoming = null;
                    try { incoming = string.IsNullOrEmpty(bodyText) ? new Dictionary<string, object>() : js.Deserialize<Dictionary<string, object>>(bodyText); }
                    catch { incoming = null; }
                    if (incoming == null)
                    {
                        SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Invalid JSON payload" }, reqOrigin);
                        return;
                    }
                    Dictionary<string, object> incNorm = NormalizeUserStore(incoming);
                    Dictionary<string, object> incDeleted = (Dictionary<string, object>)incNorm["deleted"];
                    foreach (KeyValuePair<string, object> kv in incDeleted)
                    {
                        long ts = Convert.ToInt64(kv.Value);
                        long curTs = deleted.ContainsKey(kv.Key) ? Convert.ToInt64(deleted[kv.Key]) : 0L;
                        if (ts > curTs) deleted[kv.Key] = ts;
                    }
                    Dictionary<string, object> incItems = (Dictionary<string, object>)incNorm["items"];
                    foreach (KeyValuePair<string, object> kv in incItems)
                    {
                        Dictionary<string, object> item = kv.Value as Dictionary<string, object>;
                        if (item == null || !item.ContainsKey("id")) continue;
                        string id = Convert.ToString(item["id"]);
                        long updatedAt = item.ContainsKey("updatedAt") ? Convert.ToInt64(item["updatedAt"]) : 0L;
                        long delTs = deleted.ContainsKey(id) ? Convert.ToInt64(deleted[id]) : 0L;
                        if (delTs >= updatedAt && delTs > 0) continue;
                        Dictionary<string, object> prev = items.ContainsKey(id) ? (items[id] as Dictionary<string, object>) : null;
                        long prevTs = (prev != null && prev.ContainsKey("updatedAt")) ? Convert.ToInt64(prev["updatedAt"]) : 0L;
                        if (prev == null || updatedAt >= prevTs) items[id] = item;
                    }
                    foreach (string delId in new List<string>(deleted.Keys))
                    {
                        if (!items.ContainsKey(delId)) continue;
                        Dictionary<string, object> item = items[delId] as Dictionary<string, object>;
                        long updatedAt = (item != null && item.ContainsKey("updatedAt")) ? Convert.ToInt64(item["updatedAt"]) : 0L;
                        long delTs = Convert.ToInt64(deleted[delId]);
                        if (delTs >= updatedAt && delTs > 0) items.Remove(delId);
                    }
                    long curActiveTs = Convert.ToInt64(store["activeUpdatedAt"]);
                    long incActiveTs = Convert.ToInt64(incNorm["activeUpdatedAt"]);
                    if (incActiveTs >= curActiveTs && incoming.ContainsKey("activeScore"))
                    {
                        store["activeScore"] = incNorm["activeScore"];
                        store["activeUpdatedAt"] = incActiveTs;
                    }
                    allScores[loginId] = store;
                    SaveAuthDb(db);
                    SendJsonResponse(ns, "200 OK", new { ok = true, items = items, deleted = deleted, activeScore = store["activeScore"], activeUpdatedAt = store["activeUpdatedAt"] }, reqOrigin);
                    return;
                }
                if (reqMethod == "POST")
                {
                    Dictionary<string, object> item = null;
                    try { item = js.Deserialize<Dictionary<string, object>>(bodyText); } catch { item = null; }
                    if (item == null || !item.ContainsKey("id"))
                    {
                        SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Score item with id is required" }, reqOrigin);
                        return;
                    }
                    string id = Convert.ToString(item["id"]);
                    long updatedAt = item.ContainsKey("updatedAt") ? Convert.ToInt64(item["updatedAt"]) : NowUnixMillis();
                    item["id"] = id;
                    item["updatedAt"] = updatedAt;
                    items[id] = item;
                    if (deleted.ContainsKey(id) && updatedAt >= Convert.ToInt64(deleted[id])) deleted.Remove(id);
                    allScores[loginId] = store;
                    SaveAuthDb(db);
                    SendJsonResponse(ns, "200 OK", new { ok = true, item = item }, reqOrigin);
                    return;
                }
                if (reqMethod == "DELETE")
                {
                    string delId = null;
                    foreach (string part in (rawQuery ?? "").Split('&'))
                    {
                        if (part.StartsWith("id=", StringComparison.OrdinalIgnoreCase))
                        {
                            delId = Uri.UnescapeDataString(part.Substring(3));
                            break;
                        }
                    }
                    if (string.IsNullOrEmpty(delId))
                    {
                        SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Score id is required" }, reqOrigin);
                        return;
                    }
                    long delTs = NowUnixMillis();
                    items.Remove(delId);
                    deleted[delId] = delTs;
                    allScores[loginId] = store;
                    SaveAuthDb(db);
                    SendJsonResponse(ns, "200 OK", new { ok = true, id = delId, deletedAt = delTs }, reqOrigin);
                    return;
                }
            }
            else if (rawPath.StartsWith("/api/scores/", StringComparison.OrdinalIgnoreCase))
            {
                string scoreId = rawPath.Substring("/api/scores/".Length).Trim('/');
                if (string.IsNullOrEmpty(scoreId))
                {
                    SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Score id is required" }, reqOrigin);
                    return;
                }
                if (reqMethod == "GET")
                {
                    if (!items.ContainsKey(scoreId))
                    {
                        SendJsonResponse(ns, "404 Not Found", new { ok = false, error = "NOT_FOUND", message = "Score not found" }, reqOrigin);
                        return;
                    }
                    SendJsonResponse(ns, "200 OK", new { ok = true, item = items[scoreId] }, reqOrigin);
                    return;
                }
                if (reqMethod == "PUT")
                {
                    Dictionary<string, object> item = null;
                    try { item = js.Deserialize<Dictionary<string, object>>(bodyText); } catch { item = null; }
                    if (item == null)
                    {
                        SendJsonResponse(ns, "400 Bad Request", new { ok = false, error = "INVALID_INPUT", message = "Score payload is required" }, reqOrigin);
                        return;
                    }
                    long updatedAt = item.ContainsKey("updatedAt") ? Convert.ToInt64(item["updatedAt"]) : NowUnixMillis();
                    item["id"] = scoreId;
                    item["updatedAt"] = updatedAt;
                    items[scoreId] = item;
                    if (deleted.ContainsKey(scoreId) && updatedAt >= Convert.ToInt64(deleted[scoreId])) deleted.Remove(scoreId);
                    allScores[loginId] = store;
                    SaveAuthDb(db);
                    SendJsonResponse(ns, "200 OK", new { ok = true, item = item }, reqOrigin);
                    return;
                }
                if (reqMethod == "DELETE")
                {
                    long delTs = NowUnixMillis();
                    items.Remove(scoreId);
                    deleted[scoreId] = delTs;
                    allScores[loginId] = store;
                    SaveAuthDb(db);
                    SendJsonResponse(ns, "200 OK", new { ok = true, id = scoreId, deletedAt = delTs }, reqOrigin);
                    return;
                }
            }
        }

        SendJsonResponse(ns, "405 Method Not Allowed", new { ok = false, error = "METHOD_NOT_ALLOWED", message = "Method not allowed" }, reqOrigin);
    }
}
