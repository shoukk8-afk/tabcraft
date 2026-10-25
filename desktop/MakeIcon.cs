using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;

class MakeIcon
{
    static Bitmap RenderIcon(int size)
    {
        Bitmap bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            g.Clear(Color.Transparent);

            float s = size / 256f;

            // 1. Background rounded square
            using (GraphicsPath bgPath = RoundedRect(new RectangleF(12 * s, 12 * s, 232 * s, 232 * s), 52 * s))
            {
                using (LinearGradientBrush bgBrush = new LinearGradientBrush(
                    new PointF(0, 0), new PointF(size, size),
                    Color.FromArgb(255, 15, 23, 42),
                    Color.FromArgb(255, 30, 58, 138)))
                {
                    g.FillPath(bgBrush, bgPath);
                }
                using (Pen borderPen = new Pen(Color.FromArgb(220, 56, 189, 248), 5f * s))
                {
                    g.DrawPath(borderPen, bgPath);
                }
            }

            // 2. 6 horizontal TAB staff lines across the middle
            using (Pen linePen = new Pen(Color.FromArgb(75, 148, 163, 184), 2.2f * s))
            {
                for (int i = 0; i < 6; i++)
                {
                    float y = (70 + i * 23) * s;
                    g.DrawLine(linePen, 28 * s, y, 228 * s, y);
                }
            }

            // 3. Stylized Guitar pick / body silhouette in center
            using (GraphicsPath pick = new GraphicsPath())
            {
                pick.AddBezier(
                    new PointF(128 * s, 36 * s),
                    new PointF(198 * s, 36 * s),
                    new PointF(212 * s, 118 * s),
                    new PointF(128 * s, 206 * s));
                pick.AddBezier(
                    new PointF(128 * s, 206 * s),
                    new PointF(44 * s, 118 * s),
                    new PointF(58 * s, 36 * s),
                    new PointF(128 * s, 36 * s));
                pick.CloseFigure();

                using (LinearGradientBrush pickBrush = new LinearGradientBrush(
                    new PointF(60 * s, 36 * s), new PointF(196 * s, 206 * s),
                    Color.FromArgb(240, 37, 99, 235),
                    Color.FromArgb(240, 14, 165, 233)))
                {
                    g.FillPath(pickBrush, pick);
                }
                using (Pen pickPen = new Pen(Color.FromArgb(255, 125, 211, 252), 4f * s))
                {
                    g.DrawPath(pickPen, pick);
                }
            }

            // 4. Guitar strings & frets on the pick
            using (Pen fretPen = new Pen(Color.FromArgb(140, 226, 232, 240), 2.5f * s))
            {
                g.DrawLine(fretPen, 92 * s, 72 * s, 164 * s, 72 * s);
                g.DrawLine(fretPen, 88 * s, 104 * s, 168 * s, 104 * s);
                g.DrawLine(fretPen, 94 * s, 136 * s, 162 * s, 136 * s);
            }

            // 5. Bold "TAB" badge at the bottom
            using (Font fTab = new Font("Segoe UI", 42f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            {
                StringFormat sf = new StringFormat();
                sf.Alignment = StringAlignment.Center;
                sf.LineAlignment = StringAlignment.Center;

                using (SolidBrush shadow = new SolidBrush(Color.FromArgb(180, 15, 23, 42)))
                {
                    g.DrawString("TAB", fTab, shadow, new PointF(129 * s, 108 * s), sf);
                }
                using (SolidBrush white = new SolidBrush(Color.FromArgb(255, 255, 255, 255)))
                {
                    g.DrawString("TAB", fTab, white, new PointF(128 * s, 105 * s), sf);
                }
            }

            // 6. Musical eighth note accent
            using (SolidBrush gold = new SolidBrush(Color.FromArgb(255, 251, 191, 36)))
            {
                g.FillEllipse(gold, 110 * s, 150 * s, 22 * s, 16 * s);
                using (Pen stemPen = new Pen(Color.FromArgb(255, 251, 191, 36), 4.5f * s))
                {
                    g.DrawLine(stemPen, 130 * s, 156 * s, 130 * s, 124 * s);
                    g.DrawLine(stemPen, 130 * s, 124 * s, 146 * s, 132 * s);
                }
            }
        }
        return bmp;
    }

    static GraphicsPath RoundedRect(RectangleF r, float radius)
    {
        float d = radius * 2f;
        GraphicsPath path = new GraphicsPath();
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    static void WriteIco(string path, int[] sizes)
    {
        byte[][] pngs = new byte[sizes.Length][];
        for (int i = 0; i < sizes.Length; i++)
        {
            using (Bitmap b = RenderIcon(sizes[i]))
            using (MemoryStream ms = new MemoryStream())
            {
                b.Save(ms, ImageFormat.Png);
                pngs[i] = ms.ToArray();
            }
        }

        using (FileStream fs = new FileStream(path, FileMode.Create, FileAccess.Write))
        using (BinaryWriter bw = new BinaryWriter(fs))
        {
            bw.Write((short)0);
            bw.Write((short)1);
            bw.Write((short)sizes.Length);

            int offset = 6 + 16 * sizes.Length;
            for (int i = 0; i < sizes.Length; i++)
            {
                int sz = sizes[i];
                bw.Write((byte)(sz >= 256 ? 0 : sz));
                bw.Write((byte)(sz >= 256 ? 0 : sz));
                bw.Write((byte)0);
                bw.Write((byte)0);
                bw.Write((short)1);
                bw.Write((short)32);
                bw.Write(pngs[i].Length);
                bw.Write(offset);
                offset += pngs[i].Length;
            }
            for (int i = 0; i < sizes.Length; i++)
            {
                bw.Write(pngs[i]);
            }
        }
    }

    static int Main(string[] args)
    {
        string outDir = args.Length > 0 ? args[0] : "assets";
        Directory.CreateDirectory(outDir);
        WriteIco(Path.Combine(outDir, "icon.ico"), new int[] { 16, 32, 48, 64, 128, 256 });
        using (Bitmap b192 = RenderIcon(192)) b192.Save(Path.Combine(outDir, "icon-192.png"), ImageFormat.Png);
        using (Bitmap b512 = RenderIcon(512)) b512.Save(Path.Combine(outDir, "icon-512.png"), ImageFormat.Png);
        Console.WriteLine("ICONS_GENERATED");
        return 0;
    }
}
