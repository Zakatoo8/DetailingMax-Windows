using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
#if DESIGN_PREVIEW
        if (args.Length == 1)
        {
            using (var window = new InstallerWindow(true))
            {
                window.ShowInTaskbar = false;
                window.StartPosition = FormStartPosition.Manual;
                window.Location = new Point(-2000, -2000);
                window.Show();
                Application.DoEvents();
                using (var canvas = new Bitmap(window.ClientSize.Width, window.ClientSize.Height))
                {
                    window.DrawToBitmap(canvas, window.ClientRectangle);
                    using (var clipped = new Bitmap(canvas.Width, canvas.Height))
                    using (var graphics = Graphics.FromImage(clipped))
                    {
                        graphics.SetClip(window.Region, CombineMode.Replace);
                        graphics.DrawImageUnscaled(canvas, 0, 0);
                        clipped.Save(args[0], System.Drawing.Imaging.ImageFormat.Png);
                    }
                }
            }
            return;
        }
#endif
        bool first;
        using (var instance = new System.Threading.Mutex(true, @"Local\DetailingMaxInstaller", out first))
        {
            if (!first) return;
            try { Application.Run(new InstallerWindow()); }
            finally { instance.ReleaseMutex(); }
        }
    }
}

internal sealed class InstallerWindow : Form
{
    private static readonly Color Paper = Color.White;
    private static readonly Color Surface = Color.FromArgb(247, 247, 246);
    private static readonly Color Ink = Color.FromArgb(20, 20, 20);
    private static readonly Color Muted = Color.FromArgb(103, 103, 98);
    private readonly Label step, heading, description, pathLabel;
    private readonly Panel pathCard;
    private readonly Button primary, secondary, close;
    private readonly ProgressStrip progress;
    private readonly Bitmap logo;
    private readonly ToolTip pathHint = new ToolTip();
    private string destination;
    private bool busy, installed;
    private bool restartAfterInstall;
    private CancellationTokenSource closingWait;

    public InstallerWindow(bool previewFresh = false)
    {
        Text = "DetailingMax";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        ClientSize = new Size(784, 420);
        FormBorderStyle = FormBorderStyle.None;
        BackColor = Paper;
        Font = new Font("Segoe UI", 10);
        var installedPath = previewFresh ? null : ReadInstalledPath();
        destination = installedPath ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DetailingMax");

        var sidebar = new Panel { Bounds = new Rectangle(0, 0, 248, 420), BackColor = Ink, TabStop = false };
        Controls.Add(sidebar);
        using (var stream = typeof(InstallerWindow).Assembly.GetManifestResourceStream("DetailingMax.Logo"))
        using (var image = Image.FromStream(stream))
            logo = new Bitmap(image);
        var mark = new PictureBox { Bounds = new Rectangle(49, 95, 150, 150), Image = logo, SizeMode = PictureBoxSizeMode.Zoom };
        var brand = LabelAt("DetailingMax", 12, 258, 224, 38, 21, Paper, true);
        brand.TextAlign = ContentAlignment.MiddleCenter;
        sidebar.Controls.AddRange(new Control[] { mark, brand });
        mark.MouseDown += DragWindow;
        brand.MouseDown += DragWindow;

        close = ButtonAt("×", 733, 14, 36, 36, Surface, Ink);
        close.AccessibleName = "Закрыть";
        close.Click += delegate { Close(); };
#if COMPACT_INSTALLER
        const string variant = "КОМПАКТНЫЙ УСТАНОВЩИК";
        const string intro = "Если WebView2 ещё не установлен, мастер скачает его.\nДля этого понадобится интернет.";
#else
        const string variant = "АВТОНОМНЫЙ УСТАНОВЩИК";
        const string intro = "Заказы, клиенты, календарь и склад.\nВсё хранится на этом компьютере.";
#endif
        step = LabelAt(variant, 280, 62, 448, 22, 9, Color.FromArgb(118, 87, 53), true);
        heading = LabelAt("Установить DetailingMax", 278, 90, 474, 51, 25, Ink, true);
        description = LabelAt(intro, 280, 150, 472, 81, 11, Muted, false);
        pathCard = new Panel { Bounds = new Rectangle(280, 235, 472, 66), BackColor = Surface };
        pathCard.Controls.Add(LabelAt("Папка установки", 13, 9, 444, 20, 9, Muted, true));
        pathLabel = LabelAt("", 13, 33, 444, 21, 10, Ink, false);
        pathLabel.AutoEllipsis = true;
        pathCard.Controls.Add(pathLabel);
        ShowDestination();
        progress = new ProgressStrip { Bounds = new Rectangle(280, 258, 472, 8), Visible = false };
        secondary = ButtonAt("Выбрать папку", 280, 342, 156, 46, Surface, Ink);
        primary = ButtonAt("Установить", 580, 342, 172, 46, Ink, Paper);
        Controls.AddRange(new Control[] { step, heading, description, pathCard, progress, secondary, primary, close });
        primary.Click += async delegate
        {
            if (installed)
            {
                try { Process.Start(Path.Combine(destination, "detailingmax.exe")); Close(); }
                catch (Exception) { ShowError("Не удалось открыть DetailingMax. Запустите его из меню «Пуск»."); }
            }
            else await Install();
        };
        secondary.Click += delegate
        {
            if (installed) { Close(); return; }
            if (closingWait != null) { closingWait.Cancel(); return; }
            using (var dialog = new FolderBrowserDialog())
            {
                dialog.Description = "Выберите папку, в которой создать папку DetailingMax.";
                dialog.ShowNewFolderButton = true;
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    destination = Path.Combine(dialog.SelectedPath, "DetailingMax");
                    ShowDestination();
                }
            }
        };
        if (installedPath != null)
        {
            secondary.Visible = false;
            heading.Text = "Обновить DetailingMax";
            primary.Text = "Обновить";
        }
        AcceptButton = primary;
        FormClosing += delegate(object sender, FormClosingEventArgs args) { if (busy) args.Cancel = true; };
        KeyPreview = true;
        KeyDown += delegate(object sender, KeyEventArgs args) { if (args.KeyCode == Keys.Escape && !busy) Close(); };
        MouseDown += DragWindow;
        sidebar.MouseDown += DragWindow;
        Resize += delegate { ApplyCorners(); };
        ApplyCorners();
    }

    private void ApplyCorners()
    {
        if (ClientSize.Width < 2 || ClientSize.Height < 2) return;
        var diameter = Math.Min(Math.Min(ClientSize.Width, ClientSize.Height), ClientSize.Width * 48f / 784f);
        var right = ClientSize.Width - diameter;
        var bottom = ClientSize.Height - diameter;
        using (var path = new GraphicsPath())
        {
            path.AddArc(0, 0, diameter, diameter, 180, 90);
            path.AddArc(right, 0, diameter, diameter, 270, 90);
            path.AddArc(right, bottom, diameter, diameter, 0, 90);
            path.AddArc(0, bottom, diameter, diameter, 90, 90);
            path.CloseFigure();
            var previous = Region;
            Region = new Region(path);
            if (previous != null) previous.Dispose();
        }
    }

    private void ShowDestination()
    {
        pathLabel.Text = destination;
        pathHint.SetToolTip(pathLabel, destination);
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing)
        {
            pathHint.Dispose();
            if (logo != null) logo.Dispose();
        }
    }

    private void DragWindow(object sender, MouseEventArgs args)
    {
        if (args.Button != MouseButtons.Left) return;
        ReleaseCapture();
        SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero);
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);

    private static Label LabelAt(string value, int x, int y, int w, int h, int size, Color color, bool bold)
    {
        return new Label { Text = value, Bounds = new Rectangle(x,y,w,h), ForeColor = color,
            BackColor = Color.Transparent, Font = new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular) };
    }

    private static Button ButtonAt(string value, int x, int y, int w, int h, Color background, Color foreground)
    {
        return new PaintedButton { Text = value, Bounds = new Rectangle(x,y,w,h), BackColor = background,
            ForeColor = foreground, Cursor = Cursors.Hand, FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 10, FontStyle.Bold) };
    }

    private static string ReadInstalledPath()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\DetailingMax"))
        {
            var path = key == null ? "" : Convert.ToString(key.GetValue("InstallLocation")).Trim('"');
            return Path.IsPathRooted(path) ? path : null;
        }
    }

    private async Task Install()
    {
        if (busy) return;
        bool updating = File.Exists(Path.Combine(destination, "detailingmax.exe"));
        bool canChooseFolder = secondary.Visible;
        busy = true;
        primary.Enabled = secondary.Enabled = close.Enabled = false;
        pathCard.Visible = false;
        progress.Visible = true;
        try
        {
            var folder = destination;
            if (updating)
            {
                var target = Path.GetFullPath(Path.Combine(folder, "detailingmax.exe"));
                Version version;
                Version.TryParse(FileVersionInfo.GetVersionInfo(target).ProductVersion, out version);
                bool canRequestClose = version != null && version >= new Version(0, 2, 1);
                bool autoSaves = version != null && version >= new Version(0, 2, 2);
                step.Text = "ПОДГОТОВКА К ОБНОВЛЕНИЮ";
                heading.Text = "Закрываем DetailingMax";
                description.Text = autoSaves
                    ? "DetailingMax сохраняет введённые данные и закроется автоматически."
                    : canRequestClose ? "Если DetailingMax попросит подтверждение, сохраните открытую форму."
                    : "Сохраните изменения и закройте предыдущую версию. Мастер продолжит автоматически.";
                secondary.Text = "Отменить";
                secondary.Visible = secondary.Enabled = true;
                closingWait = new CancellationTokenSource();
                var token = closingWait.Token;
                try
                {
                    if (await Task.Run(() => WaitForApplication(target, canRequestClose, token))) restartAfterInstall = true;
                }
                finally
                {
                    closingWait.Dispose();
                    closingWait = null;
                    secondary.Visible = secondary.Enabled = false;
                }
            }
            step.Text = "УСТАНОВКА";
            heading.Text = "Устанавливаем";
#if COMPACT_INSTALLER
            description.Text = "Устанавливаем приложение. При необходимости скачиваем WebView2 с сайта Microsoft.";
#else
            description.Text = "Устанавливаем приложение и проверяем встроенный WebView2. Интернет не нужен.";
#endif
            await Task.Run(() => RunPayload(folder));
            destination = ReadInstalledPath() ?? destination;
            if (!File.Exists(Path.Combine(destination, "detailingmax.exe")))
                throw new IOException("Программа не найдена после установки.");
            installed = true;
            step.Text = "УСТАНОВКА ЗАВЕРШЕНА";
            heading.Text = "DetailingMax готов";
            description.Text = "Можно открыть приложение сейчас.\nЯрлык также доступен в меню «Пуск».";
            primary.Text = "Открыть";
            secondary.Text = "Закрыть";
            secondary.Visible = true;
        }
        catch (OperationCanceledException)
        {
            step.Text = "ОБНОВЛЕНИЕ ОТМЕНЕНО";
            heading.Text = "Обновить DetailingMax";
            description.Text = "Можно запустить обновление снова, когда будете готовы.";
            primary.Text = "Обновить";
            secondary.Text = "Выбрать папку";
            secondary.Visible = canChooseFolder;
            pathCard.Visible = true;
        }
        catch (Exception error) { ShowError(error.Message); }
        finally
        {
            progress.Visible = false;
            busy = false;
            primary.Enabled = secondary.Enabled = close.Enabled = true;
        }
        if (installed && restartAfterInstall)
        {
            try { Process.Start(Path.Combine(destination, "detailingmax.exe")); Close(); }
            catch (Exception) { ShowError("Не удалось открыть DetailingMax. Запустите его из меню «Пуск»."); }
        }
    }

    private static bool WaitForApplication(string target, bool canRequestClose, CancellationToken token)
    {
        var deadline = Stopwatch.StartNew();
        bool found = false;
        var requested = new System.Collections.Generic.HashSet<int>();
        while (true)
        {
            token.ThrowIfCancellationRequested();
            bool running = false;
            foreach (var process in Process.GetProcessesByName("detailingmax"))
                using (process)
                {
                    try
                    {
                        if (!String.Equals(process.MainModule.FileName, target, StringComparison.OrdinalIgnoreCase)) continue;
                        running = found = true;
                        if (canRequestClose && !requested.Contains(process.Id) && process.CloseMainWindow())
                            requested.Add(process.Id);
                    }
                    catch (InvalidOperationException) { }
                    catch (System.ComponentModel.Win32Exception) { }
                }
            if (!running) return found;
            if (deadline.Elapsed >= TimeSpan.FromSeconds(45))
                throw new IOException(canRequestClose
                    ? "DetailingMax ещё открыт. Завершите редактирование, затем нажмите «Повторить»."
                    : "Сохраните изменения и закройте предыдущую версию DetailingMax, затем нажмите «Повторить».");
            token.WaitHandle.WaitOne(200);
        }
    }

    private void ShowError(string message)
    {
        heading.Text = "Не удалось завершить";
        description.Text = message;
        step.Text = "ОШИБКА УСТАНОВКИ";
        primary.Text = installed ? "Открыть" : "Повторить";
        pathCard.Visible = !installed;
    }

    private static void RunPayload(string destination)
    {
        var temporary = Path.Combine(Path.GetTempPath(), "DetailingMax-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temporary);
        var payload = Path.Combine(temporary, "setup.exe");
        try
        {
            using (var source = File.OpenRead(Assembly.GetExecutingAssembly().Location))
            {
                source.Seek(-48, SeekOrigin.End);
                using (var reader = new BinaryReader(source))
                {
                    var length = reader.ReadInt64();
                    var digest = reader.ReadBytes(32);
                    var marker = Encoding.ASCII.GetString(reader.ReadBytes(8));
                    if (marker != "DMSETUP1" || length <= 0 || length > source.Length - 48)
                        throw new IOException("Пакет установки повреждён.");
                    source.Seek(-48 - length, SeekOrigin.End);
                    using (var output = File.Create(payload))
                    using (var sha = SHA256.Create())
                    {
                        var buffer = new byte[65536];
                        while (length > 0)
                        {
                            var count = source.Read(buffer, 0, (int)Math.Min(length,buffer.Length));
                            if (count == 0) throw new EndOfStreamException();
                            output.Write(buffer,0,count);
                            sha.TransformBlock(buffer,0,count,buffer,0);
                            length -= count;
                        }
                        sha.TransformFinalBlock(new byte[0],0,0);
                        if (!String.Equals(Convert.ToBase64String(sha.Hash),Convert.ToBase64String(digest),StringComparison.Ordinal))
                            throw new IOException("Контрольная сумма пакета не совпала.");
                    }
                }
            }
            var settings = new ProcessStartInfo(payload, "/S /D=" + destination) {
                UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden };
            using (var runner = Process.Start(settings))
            {
                runner.WaitForExit();
                if (runner.ExitCode == 23) throw new IOException("DetailingMax ещё открыт. Закройте приложение и нажмите «Повторить».");
                if (runner.ExitCode != 0) throw new IOException("Установка завершилась ошибкой (код " + runner.ExitCode + ").");
            }
        }
        finally
        {
            try
            {
                if (File.Exists(payload)) File.Delete(payload);
                if (Directory.Exists(temporary)) Directory.Delete(temporary);
            }
            catch (IOException error) { Trace.WriteLine(error); }
            catch (UnauthorizedAccessException error) { Trace.WriteLine(error); }
        }
    }
}

internal sealed class PaintedButton : Button
{
    private bool hover;
    protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnPaint(PaintEventArgs e)
    {
        var canvas = e.Graphics;
        canvas.SmoothingMode = SmoothingMode.AntiAlias;
        canvas.Clear(Parent.BackColor);
        var w = Width - 1;
        var h = Height - 1;
        var d = Math.Min(Height - 2, Height * 24f / 46f);
        using (var outline = new GraphicsPath())
        {
            outline.AddArc(0,0,d,d,180,90);
            outline.AddArc(w-d,0,d,d,270,90);
            outline.AddArc(w-d,h-d,d,d,0,90);
            outline.AddArc(0,h-d,d,d,90,90);
            outline.CloseFigure();
            var fill = BackColor;
            if (!Enabled) fill = Color.FromArgb(238, 238, 236);
            else if (hover) fill = BackColor.GetBrightness() < .4f ? Color.FromArgb(52,47,40) : Color.FromArgb(238,238,236);
            using (var brush = new SolidBrush(fill))
                canvas.FillPath(brush,outline);
            if (Focused && ShowFocusCues)
                using (var pen = new Pen(Color.FromArgb(168,135,90), 1.5f)) canvas.DrawPath(pen,outline);
        }
        TextRenderer.DrawText(canvas, Text, Font, ClientRectangle, Enabled ? ForeColor : Color.FromArgb(100,100,96),
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
    }
}

internal sealed class ProgressStrip : Control
{
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 20 };
    private int position;

    public ProgressStrip()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
        timer.Tick += delegate { position = (position + 5) % (Width + 125); Invalidate(); };
        VisibleChanged += delegate { timer.Enabled = Visible; };
    }

    protected override void OnPaint(PaintEventArgs args)
    {
        args.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        args.Graphics.Clear(Parent.BackColor);
        using (var track = new Pen(Color.FromArgb(230,230,227),6))
        using (var marker = new Pen(Color.FromArgb(168,135,90),6))
        {
            track.StartCap = track.EndCap = LineCap.Round;
            marker.StartCap = marker.EndCap = LineCap.Round;
            args.Graphics.DrawLine(track, 4, 4, Width-4, 4);
            var start = Math.Max(4, position-120);
            var end = Math.Min(Width-4,position);
            if (end>start) args.Graphics.DrawLine(marker,start,4,end,4);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) timer.Dispose();
        base.Dispose(disposing);
    }
}
