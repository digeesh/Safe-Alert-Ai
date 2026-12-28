using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SafeAlert.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}

internal sealed class MainForm : Form
{
    private const string Home = "https://safealert-ai-8bt0.onrender.com/";
    private const string Host = "safealert-ai-8bt0.onrender.com";
    private readonly WebView2 web = new() { Dock = DockStyle.Fill };
    private readonly Label status = new() { AutoSize = true, ForeColor = Color.White };

    public MainForm()
    {
        Text = "SafeAlert AI";
        Width = 1280;
        Height = 850;
        MinimumSize = new Size(420, 480);
        BackColor = Color.FromArgb(7, 20, 38);
        var bar = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 48, Padding = new Padding(8), WrapContents = false };
        var back = new Button { Text = "Back", AutoSize = true };
        back.Click += (_, _) => { if (web.CoreWebView2?.CanGoBack == true) web.CoreWebView2.GoBack(); };
        var reload = new Button { Text = "Reload", AutoSize = true };
        reload.Click += (_, _) => { if (web.CoreWebView2 != null) web.CoreWebView2.Navigate(Home); };
        var dial = new Button { Text = "Emergency dialer", AutoSize = true, BackColor = Color.Firebrick, ForeColor = Color.White };
        dial.Click += (_, _) => ShowDialer();
        bar.Controls.AddRange(new Control[] { back, reload, dial, status });
        Controls.Add(web);
        Controls.Add(bar);
        Shown += async (_, _) => await InitializeWeb();
    }

    private static bool Trusted(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == "https" &&
        uri.Host.Equals(Host, StringComparison.OrdinalIgnoreCase) && uri.IsDefaultPort;

    private async Task InitializeWeb()
    {
        try
        {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SafeAlert", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(userDataFolder: folder);
            await web.EnsureCoreWebView2Async(env);
            web.CoreWebView2.Settings.UserAgent += " SafeAlertDesktop/2";
            web.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (Trusted(e.Uri) && Uri.TryCreate(e.Uri, UriKind.Absolute, out var messageTarget) &&
                    messageTarget.AbsolutePath == "/native-sms")
                {
                    e.Cancel = true;
                    var query = System.Web.HttpUtility.ParseQueryString(messageTarget.Query);
                    var number = query["number"] ?? "";
                    var body = query["text"] ?? "";
                    if (e.IsUserInitiated && System.Text.RegularExpressions.Regex.IsMatch(number, @"^\+\d{8,15}$") && body.Length <= 1200)
                        BeginInvoke(new Action(() => OpenExternal("sms:" + number + "?body=" + Uri.EscapeDataString(body))));
                    return;
                }
                if (Trusted(e.Uri) && Uri.TryCreate(e.Uri, UriKind.Absolute, out var target) &&
                    target.AbsolutePath == "/native-dial")
                {
                    e.Cancel = true;
                    var number = target.Query.StartsWith("?number=")
                        ? System.Net.WebUtility.UrlDecode(target.Query.Substring(8)) : "";
                    if (e.IsUserInitiated && System.Text.RegularExpressions.Regex.IsMatch(number, @"^\+?\d{2,17}$"))
                        BeginInvoke(new Action(() => ShowDialer(number)));
                    return;
                }
                if (Trusted(e.Uri)) return;
                e.Cancel = true;
                if (e.IsUserInitiated) OpenExternal(e.Uri);
            };
            web.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                if (Trusted(e.Uri)) web.CoreWebView2.Navigate(e.Uri);
                else if (e.IsUserInitiated) OpenExternal(e.Uri);
            };
            web.CoreWebView2.NavigationCompleted += (_, e) =>
                status.Text = e.IsSuccess ? "" : "Connection unavailable. Use Reload to retry.";
            web.CoreWebView2.Navigate(Home);
        }
        catch (Exception)
        {
            status.Text = "Microsoft Edge WebView2 Runtime is required.";
            MessageBox.Show(this, "Install the Microsoft Edge WebView2 Runtime, then restart SafeAlert.",
                "WebView2 unavailable", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    private void OpenExternal(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "https" && uri.Scheme != "tel" && uri.Scheme != "mailto" && uri.Scheme != "sms")) return;
        try { Process.Start(new ProcessStartInfo(value) { UseShellExecute = true }); }
        catch { MessageBox.Show(this, "No calling or browser app is available. Dial the emergency number on your phone directly."); }
    }

    private void ShowDialer(string initial = "")
    {
        using var dialog = new Form { Text = string.IsNullOrEmpty(initial) ? "Emergency dialer" : "Call saved contact", Width = 330, Height = 300,
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false };
        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(14), FlowDirection = FlowDirection.TopDown };
        var note = new Label { Text = string.IsNullOrEmpty(initial) ? "Choose your region or enter the local number." : "Confirm the saved contact number.", AutoSize = true };
        var region = new ComboBox { Width = 275, DropDownStyle = ComboBoxStyle.DropDownList };
        region.Items.AddRange(new object[] { "Choose region", "India · 112", "US · 911", "UK · 999", "EU · 112" });
        region.SelectedIndex = 0;
        region.Visible = string.IsNullOrEmpty(initial);
        var number = new TextBox { Width = 275, PlaceholderText = "Local emergency number", Text = initial };
        region.SelectedIndexChanged += (_, _) => number.Text = region.SelectedIndex switch { 1 => "112", 2 => "911", 3 => "999", 4 => "112", _ => "" };
        var call = new Button { Text = "Open calling app", Width = 275 };
        call.Click += (_, _) =>
        {
            string digits = number.Text.Trim().Replace(" ", "").Replace("-", "");
            if (!System.Text.RegularExpressions.Regex.IsMatch(digits, @"^\+?\d{2,17}$")) { MessageBox.Show(dialog, "Enter the correct phone number."); return; }
            if (MessageBox.Show(dialog, "Open the calling app for " + digits + "?", "Confirm number",
                MessageBoxButtons.OKCancel, MessageBoxIcon.Warning) == DialogResult.OK)
                OpenExternal("tel:" + digits);
        };
        var maps = new Button { Text = "Find nearby police", Width = 275 };
        maps.Click += (_, _) => OpenExternal("https://www.google.com/maps/search/police+station/");
        panel.Controls.AddRange(new Control[] { note, region, number, call, maps });
        dialog.Controls.Add(panel);
        dialog.ShowDialog(this);
    }
}
