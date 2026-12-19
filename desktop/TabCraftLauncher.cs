// TabCraft desktop launcher
//
// Serves the TabCraft web app from the install folder on http://127.0.0.1:49188 and opens it in an
// app window (Edge / Chrome "--app" mode with its own profile). Scores are stored by the app itself
// in that profile's IndexedDB, so this launcher keeps no data of its own. Sync between devices is
// done by the app through TabCraft's server (https://tabcraft-one.vercel.app/api/v2).
//
// The port never changes: the browser keeps the app's data per origin, so a different port would
// look like an empty app.
//
// Endpoints besides the static files:
//   GET  /api/desktop/ping        -> {"app":"tabcraft","api":3}  (used to detect a running launcher)
//   POST /api/desktop/heartbeat   -> 204, sent by the app window every 15 s
//   POST /api/desktop/closing     -> 204, sent when the window closes
//   GET  /api/legacy-store        -> scores saved by launchers before v3 (read once by the app to migrate)
//
// The launcher exits by itself when no window has sent a heartbeat for a while.
//
// Build (Windows, .NET Framework 4.x csc, C# 5): see desktop/build-desktop.ps1

using System;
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
    private const int PORT = 49188;
    private const int MAX_REQUEST_HEADER = 32 * 1024;
    private const int STARTUP_GRACE_SECONDS = 120;   // time for the window to open and send its first heartbeat
    private const int IDLE_EXIT_SECONDS = 75;        // no heartbeat for this long -> exit
    private const int CLOSING_EXIT_SECONDS = 20;     // after a window said it is closing

    private static string appRoot;
    private static TcpListener listener;
    private static readonly DateTime startedAt = DateTime.UtcNow;
    private static long lastBeatTicks = 0;
    private static long closingTicks = 0;

    private static string LegacyStoreFile
    {
        get
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "TabCraft", "CloudStore", "cloud-store.json");
        }
    }

    [STAThread]
    static void Main(string[] args)
    {
        // Older installers registered "TabCraft.exe --server" to start at login. There is no background
        // server any more; ignore that call instead of opening a window at every login.
        foreach (string a in args)
        {
            if (string.Equals(a, "--server", StringComparison.OrdinalIgnoreCase)) return;
        }

        appRoot = FindAppRoot();
        if (appRoot == null)
        {
            MessageBox.Show("TabCraft のファイル (index.html) が見つかりません。再インストールしてください。",
                "TabCraft", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        bool serverStarted = StartServer();
        if (!serverStarted && !IsTabCraftRunning())
        {
            MessageBox.Show(
                "ポート " + PORT + " が別のアプリに使われているため TabCraft を起動できません。\n" +
                "そのアプリを終了してから、もう一度 TabCraft を開いてください。",
                "TabCraft", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        if (!OpenAppWindow()) return;

        // Another launcher already serves the app: it keeps running for this window too.
        if (!serverStarted) return;

        while (true)
        {
            Thread.Sleep(5000);
            if (ShouldExit()) break;
        }
        try { listener.Stop(); } catch { }
    }

    // ───────────────────────── lifetime ─────────────────────────

    static bool ShouldExit()
    {
        DateTime now = DateTime.UtcNow;
        if ((now - startedAt).TotalSeconds < STARTUP_GRACE_SECONDS) return false;
        long last = Interlocked.Read(ref lastBeatTicks);
        long closing = Interlocked.Read(ref closingTicks);
        if (closing > last && (now - new DateTime(closing, DateTimeKind.Utc)).TotalSeconds > CLOSING_EXIT_SECONDS) return true;
        if (last == 0) return true;
        return (now - new DateTime(last, DateTimeKind.Utc)).TotalSeconds > IDLE_EXIT_SECONDS;
    }

    // ───────────────────────── startup helpers ─────────────────────────

    static string FindAppRoot()
    {
        // Installed layout: TabCraft.exe next to index.html. Development layout: exe in the repo root
        // or one folder below it.
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        for (int i = 0; i < 3 && dir != null; i++)
        {
            if (File.Exists(Path.Combine(dir, "index.html"))) return Path.GetFullPath(dir);
            DirectoryInfo parent = Directory.GetParent(dir.TrimEnd(Path.DirectorySeparatorChar));
            dir = parent == null ? null : parent.FullName;
        }
        return null;
    }

    static bool IsTabCraftRunning()
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + PORT + "/api/desktop/ping");
            req.Timeout = 1500;
            req.Proxy = null;
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            using (StreamReader rd = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            {
                return rd.ReadToEnd().Contains("\"tabcraft\"");
            }
        }
        catch { return false; }
    }

    static string FindAppHostBrowser()
    {
        string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] candidates = new string[]
        {
            Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(local, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(local, @"Google\Chrome\Application\chrome.exe")
        };
        foreach (string c in candidates)
        {
            if (!string.IsNullOrEmpty(c) && File.Exists(c)) return c;
        }
        return null;
    }

    static bool OpenAppWindow()
    {
        string url = "http://127.0.0.1:" + PORT + "/?desktop=1";
        string browserExe = FindAppHostBrowser();
        // The app's data (IndexedDB) lives in this browser profile. Keep the folder name unchanged.
        string profileDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TabCraft", "AppProfile");
        Directory.CreateDirectory(profileDir);

        Rectangle workArea = Screen.PrimaryScreen.WorkingArea;
        int winW = Math.Max(1220, Math.Min(1720, (int)(workArea.Width * 0.94)));
        int winH = Math.Max(780, Math.Min(1040, (int)(workArea.Height * 0.94)));
        winW = Math.Min(winW, workArea.Width);
        winH = Math.Min(winH, workArea.Height);
        int winX = workArea.Left + Math.Max(0, (workArea.Width - winW) / 2);
        int winY = workArea.Top + Math.Max(0, (workArea.Height - winH) / 2);

        if (!string.IsNullOrEmpty(browserExe))
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = browserExe;
            psi.Arguments = string.Format(
                "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size={2},{3} --window-position={4},{5} " +
                "--no-first-run --no-default-browser-check --disable-features=Translate",
                url, profileDir, winW, winH, winX, winY);
            psi.UseShellExecute = false;
            try
            {
                Process.Start(psi);
                return true;
            }
            catch { }
        }

        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            return true;
        }
        catch (Exception ex)
        {
            MessageBox.Show("TabCraft の起動に失敗しました:\n" + ex.Message, "TabCraft", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }
    }

    // ───────────────────────── HTTP server ─────────────────────────

    static bool StartServer()
    {
        try
        {
            listener = new TcpListener(IPAddress.Loopback, PORT);
            listener.Start();
        }
        catch
        {
            return false;
        }
        Thread t = new Thread(AcceptLoop);
        t.IsBackground = true;
        t.Start();
        return true;
    }

    static void AcceptLoop()
    {
        while (true)
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); }
            catch { return; }
            ThreadPool.QueueUserWorkItem(HandleClient, client);
        }
    }

    class Request
    {
        public string Method = "GET";
        public string Path = "/";
        public string Host = "";
        public bool KeepAlive = false;
    }

    static void HandleClient(object state)
    {
        using (TcpClient client = (TcpClient)state)
        {
            try
            {
                client.ReceiveTimeout = 10000;
                client.SendTimeout = 10000;
                NetworkStream ns = client.GetStream();
                Request req = ReadRequest(ns);
                if (req == null) return;
                Route(ns, req);
            }
            catch { }
        }
    }

    // Reads the request line and headers. Request bodies are not used by any endpoint and are ignored.
    static Request ReadRequest(NetworkStream ns)
    {
        MemoryStream ms = new MemoryStream();
        byte[] buf = new byte[4096];
        int end = -1;
        while (end < 0)
        {
            int r = ns.Read(buf, 0, buf.Length);
            if (r <= 0) return null;
            ms.Write(buf, 0, r);
            if (ms.Length > MAX_REQUEST_HEADER) return null;
            end = FindHeaderEnd(ms.GetBuffer(), (int)ms.Length);
        }
        string head = Encoding.ASCII.GetString(ms.GetBuffer(), 0, end);
        string[] lines = head.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        string[] first = lines[0].Split(' ');
        if (first.Length < 2) return null;
        Request req = new Request();
        req.Method = first[0].ToUpperInvariant();
        req.Path = first[1];
        for (int i = 1; i < lines.Length; i++)
        {
            int c = lines[i].IndexOf(':');
            if (c <= 0) continue;
            string name = lines[i].Substring(0, c).Trim();
            string value = lines[i].Substring(c + 1).Trim();
            if (name.Equals("Host", StringComparison.OrdinalIgnoreCase)) req.Host = value;
        }
        return req;
    }

    static int FindHeaderEnd(byte[] data, int len)
    {
        for (int i = 0; i + 3 < len; i++)
        {
            if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10) return i;
        }
        return -1;
    }

    static void Route(NetworkStream ns, Request req)
    {
        // Only answer requests addressed to this server by name (blocks DNS-rebinding pages).
        string host = req.Host.ToLowerInvariant();
        if (host != "127.0.0.1:" + PORT && host != "localhost:" + PORT)
        {
            Send(ns, "421 Misdirected Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Misdirected request"), req.Method);
            return;
        }

        string path = req.Path;
        int q = path.IndexOf('?');
        if (q >= 0) path = path.Substring(0, q);
        try { path = Uri.UnescapeDataString(path); } catch { Send(ns, "400 Bad Request", "text/plain", new byte[0], req.Method); return; }

        if (path == "/api/desktop/ping")
        {
            SendNoStore(ns, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"app\":\"tabcraft\",\"api\":3}"), req.Method);
            return;
        }
        if (path == "/api/desktop/heartbeat" && req.Method == "POST")
        {
            Interlocked.Exchange(ref lastBeatTicks, DateTime.UtcNow.Ticks);
            SendNoStore(ns, "204 No Content", "text/plain", new byte[0], req.Method);
            return;
        }
        if (path == "/api/desktop/closing" && req.Method == "POST")
        {
            Interlocked.Exchange(ref closingTicks, DateTime.UtcNow.Ticks);
            SendNoStore(ns, "204 No Content", "text/plain", new byte[0], req.Method);
            return;
        }
        if (path == "/api/legacy-store" && req.Method == "GET")
        {
            byte[] data = Encoding.UTF8.GetBytes("{}");
            try
            {
                if (File.Exists(LegacyStoreFile)) data = File.ReadAllBytes(LegacyStoreFile);
            }
            catch { }
            SendNoStore(ns, "200 OK", "application/json; charset=utf-8", data, req.Method);
            return;
        }
        if (path.StartsWith("/api/", StringComparison.Ordinal))
        {
            SendNoStore(ns, "404 Not Found", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"NOT_FOUND\"}"), req.Method);
            return;
        }
        if (req.Method != "GET" && req.Method != "HEAD")
        {
            Send(ns, "405 Method Not Allowed", "text/plain", new byte[0], req.Method);
            return;
        }
        ServeStatic(ns, path, req.Method);
    }

    static readonly string[] BlockedTopFolders = new string[] { "src", "api", "desktop", "scripts", "tests", "node_modules" };

    static void ServeStatic(NetworkStream ns, string path, string method)
    {
        string rel = path.TrimStart('/');
        if (rel.Length == 0 || rel.EndsWith("/")) rel += "index.html";
        rel = rel.Replace('/', Path.DirectorySeparatorChar);

        string[] parts = rel.Split(Path.DirectorySeparatorChar);
        bool blocked = false;
        foreach (string p in parts)
        {
            if (p.StartsWith(".")) blocked = true;  // dot files and ".." segments
        }
        foreach (string b in BlockedTopFolders)
        {
            if (string.Equals(parts[0], b, StringComparison.OrdinalIgnoreCase)) blocked = true;
        }
        if (rel.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) blocked = true;

        string root = appRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string full = null;
        if (!blocked)
        {
            try { full = Path.GetFullPath(Path.Combine(root, rel)); } catch { full = null; }
        }
        if (full == null || !full.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
        {
            Send(ns, "404 Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), method);
            return;
        }
        byte[] body;
        try { body = File.ReadAllBytes(full); }
        catch
        {
            Send(ns, "500 Internal Server Error", "text/plain", new byte[0], method);
            return;
        }
        Send(ns, "200 OK", GetMimeType(full), body, method);
    }

    static string GetMimeType(string path)
    {
        string ext = Path.GetExtension(path).ToLowerInvariant();
        switch (ext)
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "application/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": return "application/json; charset=utf-8";
            case ".webmanifest": return "application/manifest+json; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg":
            case ".jpeg": return "image/jpeg";
            case ".ico": return "image/x-icon";
            case ".woff2": return "font/woff2";
            case ".woff": return "font/woff";
            case ".ttf": return "font/ttf";
            case ".mp3": return "audio/mpeg";
            case ".wav": return "audio/wav";
            default: return "application/octet-stream";
        }
    }

    static void SendNoStore(NetworkStream ns, string status, string mime, byte[] body, string method)
    {
        Write(ns, status, mime, body, method, "Cache-Control: no-store\r\n");
    }

    static void Send(NetworkStream ns, string status, string mime, byte[] body, string method)
    {
        // "no-cache" = always revalidate, so an updated install is picked up on the next start.
        Write(ns, status, mime, body, method, "Cache-Control: no-cache\r\n");
    }

    static void Write(NetworkStream ns, string status, string mime, byte[] body, string method, string extra)
    {
        string head =
            "HTTP/1.1 " + status + "\r\n" +
            "Content-Type: " + mime + "\r\n" +
            "Content-Length: " + body.Length + "\r\n" +
            "X-Content-Type-Options: nosniff\r\n" +
            "Referrer-Policy: no-referrer\r\n" +
            extra +
            "Connection: close\r\n\r\n";
        byte[] h = Encoding.ASCII.GetBytes(head);
        ns.Write(h, 0, h.Length);
        if (method != "HEAD" && body.Length > 0) ns.Write(body, 0, body.Length);
        ns.Flush();
    }
}
