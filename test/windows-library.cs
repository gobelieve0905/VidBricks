// Compiled only by the Windows desktop smoke job. Run on an STA with no real settings.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;

internal sealed partial class Library
{
    static void Require(bool valid,string message)
    {
        if(!valid) throw new Exception(message);
    }

    internal static void TestLibrary(string output)
    {
        var preferences=new Preferences {recent=new List<string>(),entries=new Dictionary<string,string>()};
        using(var window=new Library(preferences)) {
            window.Show();
            Application.DoEvents();
            Require(window.AllowDrop && !window.AutoScroll,"Only the recent list should scroll");
            var actions=window.header.Controls.OfType<Button>().ToArray();
            Require(actions.Select(b=>b.Text).SequenceEqual(new[]{"插件与工具","新建工程","打开工程"}),"Unexpected library actions");
            Require(window.list.Controls.Count==0 && !window.cancel.Visible,"Invalid empty state");
            string dir=Path.Combine(Workspace.Root,"standard");
            window.settings.recent.Add(dir);
            window.RefreshRows();
            foreach(int width in new[]{710,960,720}) {
                window.ClientSize=Theme.Box(0,0,width,452).Size;
                Application.DoEvents();
                Require(actions.All(b=>b.Visible && window.header.ClientRectangle.Contains(b.Bounds)),"Header button clipped");
                Require(actions[0].Right<actions[1].Left && actions[1].Right<actions[2].Left,"Header buttons overlap");
                Require(window.list.Bottom<=window.footer.Top+1 && window.status.Right<window.automatic.Left,"Footer overlaps");
                var row=window.list.Controls[0];
                Require(row.Controls[0].Text=="打开" && row.ContextMenuStrip.Items[1].Text=="从列表移除","Recent menu missing");
            }
            using(var image=new Bitmap(window.Width,window.Height)) {
                window.DrawToBitmap(image,new Rectangle(Point.Empty,window.Size));
                image.Save(Path.Combine(output,"windows-library.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            using(var worker=new Workspace()) {
                window.Busy(worker);
                Require(!window.header.Enabled && !window.list.Enabled && window.cancel.Visible,"Busy state broken");
                window.cancel.PerformClick();
                Require(worker.Stopped && window.header.Enabled && window.list.Enabled,"Cancel did not restore library");
                window.sessions[dir]=worker;
                window.RefreshRows();
                var row=window.list.Controls[0];
                Require(row.Controls[0].Text=="回到 Studio" && row.ContextMenuStrip.Items[1].Text=="停止工程","Running menu missing");
                window.sessions.Clear();
            }
            for(int i=0;i<14;i++) window.settings.recent.Add(dir+" "+i);
            window.RefreshRows();
            Application.DoEvents();
            Require(window.list.VerticalScroll.Visible && !window.list.HorizontalScroll.Visible,"Wrong project list scrolling");
            bool toolsChecked=false;
            window.BeginInvoke(new Action(()=>{
                var dialog=Application.OpenForms.Cast<Form>().Single(form=>form.Text=="插件与外部工具");
                var buttons=dialog.Controls[0].Controls.OfType<Button>().Select(b=>b.Text).ToList();
                toolsChecked=buttons.Contains("复制 CLI 路径") && buttons.Contains("导出 Codex 插件 ZIP") && buttons.Contains("下载并安装");
                dialog.Close();
            }));
            actions[0].PerformClick();
            Require(toolsChecked,"Missing plugin or update controls");
            window.Close();
        }
    }
}

internal static class LibrarySmoke
{
    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        Library.TestLibrary(args[0]);
        Console.WriteLine("Windows library layout and interactions OK");
    }
}
