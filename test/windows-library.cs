// Compiled only by the Windows desktop smoke job. Run on an STA with no real settings.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Library
{
    static void Require(bool valid,string message)
    {
        if(!valid) throw new Exception(message);
    }

    internal static void TestWorkspace()
    {
        var url="http://127.0.0.1:42123/?composition=scene_1-B#vidbricks="+new string('a',64);
        Require(Workspace.StudioUrl(url),"Current editor address rejected");
        Require(Workspace.DisplayStatus("Opening "+url+" (retry)").EndsWith("#vidbricks=… (retry)"),"Status exposes the session");
        Require(Workspace.DisplayStatus(@"D:\A&B\film\details.txt")==@"D:\A&B\film\details.txt","Status changed the path");
        foreach(var bad in new[]{url+"!",url.Replace("42123","65536"),url.Replace("42123","80"),
            url.Replace("127.0.0.1","example.com"),url.Replace("scene_1-B","A&B"),url.Replace("#","?")})
            Require(!Workspace.StudioUrl(bad),"Unexpected editor address accepted");
        Require(Workspace.FileBrowserUrl("file:///C:/Users/test/.vidbricks/editor/http-bridge/browser/index.html"),"File editor address rejected");
        Require(!Workspace.FileBrowserUrl("file:///C:/Users/test/index.html"),"Unexpected file editor address accepted");
        Require(!Workspace.FileBrowserUrl("http://127.0.0.1:42123/browser/index.html"),"HTTP file editor address accepted");
        Require(Workspace.Quote(@"C:\")=="\"C:\\\\\"","Drive root quoting");
        Require(Workspace.Quote(@"C:\中文 路径\A&B")=="\"C:\\中文 路径\\A&B\"","Project path quoting");
        var plan=Workspace.Json.Deserialize<Reply>("{\"migrate\":true,\"layers\":8}");
        Require(plan.migrate && plan.layers==8,"Migration reply was lost");
        var file=Workspace.Json.Deserialize<Reply>("{\"fileTransport\":{\"transport\":\"file-bearer\",\"browserUrl\":\"file:///C:/browser/index.html\"}}");
        Require(file.fileTransport!=null && Workspace.FileBrowserUrl(file.fileTransport.browserUrl),"File transport reply was lost");
        var embedded=Workspace.Json.Deserialize<Reply>("{\"fileResponse\":{\"id\":\"native-1\",\"status\":200,\"headers\":{\"content-type\":\"application/json\"},\"body\":\"e30=\"}}");
        Require(embedded.fileResponse!=null && embedded.fileResponse.id=="native-1" && embedded.fileResponse.status==200 &&
            embedded.fileResponse.headers["content-type"]=="application/json","Embedded WebView2 response was lost");
        var runtime=WebView2Host.RuntimeErrorMessage(new System.Runtime.InteropServices.COMException(
            "Class not registered",unchecked((int)0x80040154)));
        Require(runtime.IndexOf("Evergreen",StringComparison.OrdinalIgnoreCase)>=0,"Missing WebView2 Runtime message is unclear");
    }

    sealed class ReleaseHandler : HttpMessageHandler
    {
        internal int calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
        {
            calls++;
            if(calls==1) throw new TaskCanceledException();
            return Task.FromResult(new HttpResponseMessage(calls==2 ? System.Net.HttpStatusCode.OK : System.Net.HttpStatusCode.Forbidden) {
                Content=new StringContent("release")
            });
        }
    }

    internal static async Task TestRelease()
    {
        using(var limited=new HttpResponseMessage(System.Net.HttpStatusCode.Forbidden)) {
            limited.Headers.Add("X-RateLimit-Remaining","0");
            limited.Headers.Add("X-RateLimit-Reset","2000000000");
            var failure=ReleaseFailure(limited);
            Require(failure.Data.Contains("checkPatch") && failure.Message.Contains(":"),"Missing fallback or reset time");
        }
        using(var busy=new HttpResponseMessage((System.Net.HttpStatusCode)429)) {
            busy.Headers.Add("Retry-After","120");
            Require(ReleaseFailure(busy).Message.Contains(":"),"Retry-After not displayed");
        }
        using(var other=new HttpResponseMessage(System.Net.HttpStatusCode.NotFound))
            Require(!ReleaseFailure(other).Data.Contains("checkPatch"),"Unexpected release fallback");
        var handler=new ReleaseHandler();
        using(var http=new HttpClient(handler)) {
            int retries=0;
            var data=await LatestRelease(http,CancellationToken.None,()=>retries++);
            Require(data=="release" && retries==1 && handler.calls==2,"Timeout retry failed");
            try {
                await LatestRelease(http,CancellationToken.None,()=>retries++);
                throw new Exception("HTTP error ignored");
            } catch(InvalidDataException ex) {
                Require(ex.Message.Contains("403") && retries==1 && handler.calls==3,"Unexpected HTTP retry");
            }
        }
    }

    internal static void TestDownload()
    {
        var bytes=new byte[204800];
        foreach(long size in new long[]{bytes.Length,0,bytes.Length+1}) {
            var values=new List<int>();
            using(var input=new MemoryStream(bytes))
            using(var output=new MemoryStream()) {
                try {
                    CopyDownload(input,output,size,values.Add,System.Threading.CancellationToken.None).GetAwaiter().GetResult();
                    Require(size<=bytes.Length && output.Length==bytes.Length,"Partial download accepted");
                    Require(size==0 ? values.Count==0 : values.SequenceEqual(new[]{40,80,100}),"Invalid download progress");
                } catch(InvalidDataException) { Require(size>bytes.Length,"Unexpected download error"); }
            }
        }
    }

    static void CheckCorners(Control control,Color background)
    {
        using(var image=new Bitmap(control.Width,control.Height)) {
            control.DrawToBitmap(image,control.ClientRectangle);
            foreach(int x in new[]{0,image.Width-1}) foreach(int y in new[]{0,image.Height-1})
                Require(image.GetPixel(x,y).GetBrightness()>background.GetBrightness()-0.1f,"Dark corner on "+control.AccessibleName);
        }
    }

    void CheckHeaderLayout()
    {
        Require(header.ClientSize.Width==ClientSize.Width && footer.ClientSize.Width==ClientSize.Width && footer.Bottom==ClientSize.Height &&
            header.Bottom==list.Top && list.Bottom==footer.Top && list.Height>=Theme.Px(66) &&
            list.Left==Theme.Px(24) && list.Right==ClientSize.Width-list.Left,
            "Inconsistent library bounds at scale "+Theme.Scale+", window "+ClientSize+", header "+header.Bounds+
            ", list "+list.Bounds+", footer "+footer.Bounds);
        CheckHeaderControls();
    }

    void CheckHeaderControls()
    {
        var controls=header.Controls.Cast<Control>().ToArray();
        var geometry=" at scale "+Theme.Scale+", window "+ClientSize+", header "+header.ClientRectangle+
            ", controls "+String.Join(", ",controls.Select(c=>c.TabIndex+" "+c.Text+" "+c.Bounds));
        for(int i=0;i<controls.Length;i++) {
            var item=controls[i];
            Require(item.Visible && header.ClientRectangle.Contains(item.Bounds),"Header control clipped: "+item.Text+geometry);
            foreach(var other in controls.Skip(i+1))
                Require(!item.Bounds.IntersectsWith(other.Bounds),"Header controls overlap: "+item.Text+" / "+other.Text+geometry);
        }
        var language=controls.OfType<ComboBox>().Single();
        var layout=new Theme.HeaderLayout((int)Math.Round(header.ClientSize.Width/Theme.Scale));
        var subtitle=Theme.Box(81,layout.LogoTop+23,layout.TextWidth,22);
        var brand=Theme.Box(80,layout.LogoTop-4,layout.TextWidth,30);
        Require(header.ClientRectangle.Contains(brand) && header.ClientRectangle.Contains(subtitle) &&
            controls.All(c=>!c.Bounds.IntersectsWith(brand) && !c.Bounds.IntersectsWith(subtitle)),
            "Header actions cover the brand "+brand+" or drop hint "+subtitle+geometry);
        var actions=controls.OfType<ActionButton>().OrderBy(button=>button.TabIndex).Select(button=>button.Bounds);
        Require(actions.SequenceEqual(new[]{layout.CreateBounds,layout.OpenBounds,layout.ToolsBounds}) &&
            language.Location==layout.LanguageLocation(language.Height),"Stale header positions"+geometry);
        Require(language.Right<layout.CreateBounds.Left && layout.CreateBounds.Right<layout.OpenBounds.Left &&
            layout.ToolsBounds.Top>layout.OpenBounds.Bottom,"Header action order"+geometry);
        using(var graphics=header.CreateGraphics())
        using(var titleFont=new Font("Segoe UI",22,FontStyle.Bold,GraphicsUnit.Pixel))
        using(var hintFont=new Font(Theme.BodyFamily,13,GraphicsUnit.Pixel)) {
            Require(graphics.MeasureString("VidBricks",titleFont).Width<=layout.TextWidth &&
                graphics.MeasureString(Language.T("拖入工程文件夹或工程清单","Drop a folder or manifest"),hintFont).Width<=layout.TextWidth,
                "Insufficient width for the full brand and drop hint");
        }
        Require(language.DropDownStyle==ComboBoxStyle.DropDownList && language.Text==(Language.English?"English":"简体中文"),
            "Language picker does not show the selected language");
        // WinForms enumerates controls in z-order. Check the labels against
        // the same keyboard order as the visual bounds in both arrangements.
        var expected=Language.English?new[]{"English","New","Open","Tools"}:new[]{"简体中文","新建工程","打开工程","插件与工具"};
        Require(controls.OrderBy(c=>c.TabIndex).Select(c=>c.Text).SequenceEqual(expected) &&
            controls.OfType<Button>().All(b=>b.TabStop && b.Text==b.AccessibleName),
            "Header labels or keyboard order do not match the layout"+geometry);
        using(var image=new Bitmap(language.Width,language.Height)) {
            language.DrawToBitmap(image,language.ClientRectangle);
            int ink=0;
            for(int y=Theme.Px(5);y<image.Height-Theme.Px(5);y++)
                for(int x=Theme.Px(9);x<image.Width-Theme.Px(30);x++)
                    if(image.GetPixel(x,y).GetBrightness()<0.6f) ink++;
            Require(ink>16,"Language picker renders an empty value");
        }
    }

    void CheckDetails(string output)
    {
        int height=list.Height;
        Status("服务已连接。");
        Require(!details.Visible && !status.Multiline && status.Text=="服务已连接。","Unexpected details for short status");
        Status("请重新打开工程。",true);
        Require(details.Visible,"Single-line error lost details");
        Status(new string('X',180));
        Require(details.Visible,"Long message lost details");
        string first="无法打开工程。请核对工程目录及访问权限。";
        string diagnostic=first+"\nD:\\Studio\\Music & Art\\Poster\r\n"+
            String.Join("\n",Enumerable.Range(1,32).Select(i=>"媒体路径 "+i+" · Footage / Scene "+i+".mov"));
        Status(diagnostic,true);
        Require(status.Text==first && details.Visible && status.Right<details.Left &&
            details.Right<automatic.Left && list.Height==height,"Expanded details moved project rows");
        details.PerformClick();
        var box=projectDetails;
        Require(box!=null && box.Visible && box.Owner==this && Enabled && box.CancelButton!=null,"Missing nonblocking details window");
        var body=box.Controls.OfType<TextBox>().Single();
        Require(body.ReadOnly && body.Multiline && body.ScrollBars==ScrollBars.Vertical &&
            body.Text.Replace("\r","")==diagnostic.Replace("\r","") && body.SelectionStart==0,"Details clipped or not selectable");
        Require(box.Controls.Cast<Control>().All(c=>box.ClientRectangle.Contains(c.Bounds)) &&
            box.Controls.OfType<Button>().All(b=>b.Top>body.Bottom),"Details overlap actions");
        using(var image=new Bitmap(box.Width,box.Height)) {
            box.DrawToBitmap(image,new Rectangle(Point.Empty,box.Size));
            image.Save(Path.Combine(output,"windows-library-details.png"),System.Drawing.Imaging.ImageFormat.Png);
        }
        details.PerformClick();
        Require(projectDetails==box,"Multiple windows for the same log");
        ((Button)box.CancelButton).PerformClick();
        Require(projectDetails==null,"Close did not dismiss details");
        string copied=null;
        ShowProjectDetails(value=>copied=value);
        Require(copied==null,"Copied without user action");
        Status("准备就绪");
        projectDetails.Controls.OfType<Button>().Single(b=>b.Text=="复制").PerformClick();
        Require(copied==diagnostic,"Copy picked up later progress");
        projectDetails.Close();
        ShowProjectDetails(value=>{throw new System.Runtime.InteropServices.ExternalException();});
        projectDetails.Controls.OfType<Button>().Single(b=>b.Text=="复制").PerformClick();
        Require(projectDetails.Controls.OfType<TextBox>().Single().SelectedText=="准备就绪","Locked clipboard lost manual fallback");
        projectDetails.Close();
        Status("已连接\n链接有效");
        Require(details.Visible && status.Text=="已连接","Multiple lines need details without an error");
    }

    void CheckUpdateLayout()
    {
        var controls=footer.Controls.Cast<Control>().Where(c=>c.Visible).ToArray();
        foreach(var item in controls) {
            Require(footer.ClientRectangle.Contains(item.Bounds),"Footer control clipped: "+item.AccessibleName);
            Require(controls.All(other=>other==item || !item.Bounds.IntersectsWith(other.Bounds)),
                "Overlapping footer control: "+item.AccessibleName);
        }
        Require(status.Width>=Theme.Px(64) && updateText.Right<install.Left &&
            install.Top>check.Bottom && install.TabIndex>check.TabIndex,"Update action obscures project status");
    }

    static void CheckScaledLayout(string output,float scale,string language)
    {
        Theme.Scale=scale;
        var preferences=new Preferences {language=language,entries=new Dictionary<string,string>(),
            recent=new List<string>{@"D:\制作团队\航拍素材\山地纪录片\第四章", @"C:\Studio\Learning\Geometry and projection"}};
        using(var window=new Library(preferences)) {
            window.Show();
            Application.DoEvents();
            var area=Screen.FromControl(window).WorkingArea;
            Require(window.Width<=Math.Max(area.Width,window.MinimumSize.Width) &&
                window.Height<=Math.Max(area.Height,window.MinimumSize.Height),
                "Initial window exceeds the working area: "+window.Bounds+" / "+area);
            window.CheckHeaderLayout();
            Require(window.list.Controls.Count==2,"Scaled recent projects missing");
            foreach(Control row in window.list.Controls) {
                var buttons=row.Controls.OfType<Button>().ToArray();
                Require(buttons.Length==2 && !buttons[0].Bounds.IntersectsWith(buttons[1].Bounds),"Overlapping project buttons");
                Require(buttons.All(b=>row.ClientRectangle.Contains(b.Bounds)) && buttons.All(b=>b.AccessibleName.Contains(Path.GetFileName(row.AccessibleName))),
                    "Clipped or ambiguous project button");
            }
            Require(window.automatic.Right<window.check.Left && window.status.Right<window.automatic.Left,"Scaled footer overlaps");
            using(var image=new Bitmap(window.Width,window.Height)) {
                window.DrawToBitmap(image,new Rectangle(Point.Empty,window.Size));
                image.Save(Path.Combine(output,"windows-library-"+language+"-"+(int)(scale*100)+".png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            window.UpdateStatus("Available",true);
            window.Status("Check project folder.\nDirectory unavailable.",true);
            Require(window.details.Text==Language.T("详情","Details") && window.details.Visible &&
                window.status.Right<window.details.Left,"Scaled details overlap");
            window.CheckUpdateLayout();
            using(var worker=new Workspace()) {
                window.Busy(worker);
                window.ProjectProgress(new Reply {progress=Language.T("正在准备工程\n检查所需文件","Preparing project\nChecking files"),percent=42});
                foreach(int width in new[]{480,600,649,650,720,649,651,601,480}) {
                    // Resize the outer frame as a user would. WinForms can cache
                    // a requested ClientSize larger than the OS tracking limit.
                    var requested=window.SizeFromClientSize(Theme.Box(0,0,width,width==480?310:420).Size);
                    window.Size=requested;
                    Application.DoEvents();
                    Require(window.Width==Math.Min(requested.Width,SystemInformation.MaxWindowTrackSize.Width) &&
                        window.Height==Math.Min(requested.Height,SystemInformation.MaxWindowTrackSize.Height),
                        "Unexpected resized frame: "+window.Size+" for "+requested);
                    window.CheckHeaderLayout();
                    window.checking=true;
                    window.UpdateStatus(Language.T("有可用更新","Update available"),true);
                    window.CheckUpdateLayout();
                    Require(!window.install.Enabled && window.downloadBar.Visible,"Pending check allows duplicate actions");
                    window.checking=false;
                    window.UpdateStatus(Language.T("有可用更新","Update available"),true);
                    window.CheckUpdateLayout();
                    Require(window.install.Enabled && window.install.Visible && window.details.Visible && window.cancel.Visible &&
                        window.preparation.Percent==42 && !window.downloadBar.Visible,"Update displaced project controls");
                    if((width==600 || width==480) && scale>=2)using(var image=new Bitmap(window.Width,window.Height)) {
                        window.DrawToBitmap(image,new Rectangle(Point.Empty,window.Size));
                        var state=width==600?"available":"compact";
                        image.Save(Path.Combine(output,"windows-library-"+state+"-"+language+".png"),System.Drawing.Imaging.ImageFormat.Png);
                    }
                }
                window.Busy(null);
            }
            window.settings.recent.Clear();
            window.RefreshRows();
            window.CheckHeaderLayout();
            Require(window.list.Controls.Count==0 && !window.list.HorizontalScroll.Visible,"Empty list still scrolls horizontally");
            using(var image=new Bitmap(window.Width,window.Height)) {
                window.DrawToBitmap(image,new Rectangle(Point.Empty,window.Size));
                image.Save(Path.Combine(output,"windows-library-empty-"+(int)(scale*100)+".png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            // A child panel is not subject to the desktop track limit. Exercise
            // both sides of the breakpoint at full scale even on small desktops.
            window.header.Dock=DockStyle.None;
            foreach(int width in new[]{649,650,720,480}) {
                window.header.Width=Theme.Px(width);
                Application.DoEvents();
                Require(window.header.Width==Theme.Px(width),"Header size limited by the desktop");
                window.CheckHeaderControls();
            }
            window.Close();
        }
    }

    internal static void TestLibrary(string output)
    {
        Theme.UseScreenScale();
        if(Environment.GetEnvironmentVariable("VIDBRICKS_PREVIEW")=="1") {
            using(var english=new Library(new Preferences {language="en",recent=new List<string>(),entries=new Dictionary<string,string>()})) {
                english.Show();
                Application.DoEvents();
                using(var image=new Bitmap(english.Width,english.Height)) {
                    english.DrawToBitmap(image,new Rectangle(Point.Empty,english.Size));
                    image.Save(Path.Combine(output,"windows-library-en.png"),System.Drawing.Imaging.ImageFormat.Png);
                }
                Require(english.Text=="Project library" && Language.English,"English preference missing");
                english.CheckHeaderLayout();
                english.Close();
            }
        }
        var preferences=new Preferences {recent=new List<string>(),entries=new Dictionary<string,string>()};
        using(var window=new Library(preferences)) {
            window.Show();
            Application.DoEvents();
            Require(window.AllowDrop && !window.AutoScroll,"Only the recent list should scroll");
            Require(window.list.Controls.Count==0 && !window.cancel.Visible,"Invalid empty state");
            using(var firstLaunch=new Bitmap(window.Width,window.Height)) {
                window.DrawToBitmap(firstLaunch,new Rectangle(Point.Empty,window.Size));
                firstLaunch.Save(Path.Combine(output,"windows-library.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            Require(!Language.English && window.Text=="工程库","Default language missing");
            window.CheckHeaderLayout();
            var actions=window.header.Controls.OfType<Button>().ToArray();
            foreach(var action in actions) CheckCorners(action,Theme.Paper);
            CheckCorners(window.automatic,Theme.Paper);
            CheckCorners(window.check,Theme.Paper);
            string dir=Path.Combine(Workspace.Root,"standard");
            window.settings.recent.Add(dir);
            window.RefreshRows();
            foreach(int width in new[]{710,960,720}) {
                window.ClientSize=Theme.Box(0,0,width,452).Size;
                Application.DoEvents();
                window.Status("编辑器已在默认浏览器打开，可在此切换工程。");
                window.UpdateStatus("检查更新超时，请检查网络或系统代理后重试。");
                Require(window.status.Bottom<=window.updateText.Top && window.footer.ClientRectangle.Contains(window.updateText.Bounds),
                    "Project and update messages overlap");
                Require(window.updateText.PreferredSize.Width<=window.updateText.Width &&
                    TextRenderer.MeasureText(window.status.Text,window.status.Font).Width<=window.status.Width &&
                    !window.details.Visible,"Footer message clipped");
                window.CheckHeaderLayout();
                Require(window.list.Bottom<=window.footer.Top+1 && window.status.Right<window.automatic.Left,"Footer overlaps");
                var row=window.list.Controls[0];
                Require(row.Controls.OfType<Button>().OrderBy(b=>b.Left).Select(b=>b.Text).SequenceEqual(new[]{"打开","更多操作"}) &&
                    row.ContextMenuStrip.Items[1].Text=="从列表移除","Recent actions or menu missing");
            }
            using(var image=new Bitmap(window.Width,window.Height)) {
                window.DrawToBitmap(image,new Rectangle(Point.Empty,window.Size));
                image.Save(Path.Combine(output,"windows-library-recent.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            window.CheckDetails(output);
            using(var worker=new Workspace()) {
                window.Busy(worker);
                Require(!window.header.Enabled && !window.list.Enabled && window.cancel.Visible,"Busy state broken");
                Require(window.preparation.Visible && window.preparation.Percent==null,"Initial preparation not visible");
                window.ProjectProgress(new Reply { progress="正在准备内置依赖",percent=64 });
                window.checking=true;
                window.UpdateStatus("正在下载 v0.5.0  38%",false,38);
                Application.DoEvents();
                Require(window.preparation.Percent==64 && window.downloadBar.Percent==38,"Progress bars not independent");
                Require(window.preparation.Left==Theme.Px(24) && window.preparation.Right<window.cancel.Left &&
                    window.cancel.Right<window.automatic.Left && window.preparation.Bottom<window.updateText.Top &&
                    window.updateText.Bottom<window.downloadBar.Top && window.footer.ClientRectangle.Contains(window.downloadBar.Bounds),"Progress overlaps controls");
                using(var busy=new Bitmap(window.Width,window.Height)) {
                    window.DrawToBitmap(busy,new Rectangle(Point.Empty,window.Size));
                    busy.Save(Path.Combine(output,"windows-library-progress.png"),System.Drawing.Imaging.ImageFormat.Png);
                }
                window.ProjectProgress(new Reply { progress="正在启动编辑器…" });
                Require(window.preparation.Percent==null && window.downloadBar.Visible,"Launch did not reset copy percent");
                window.ProjectProgress(new Reply { progress="正在恢复工程\n重新连接中" });
                Require(window.details.Visible && window.details.Right<window.cancel.Left &&
                    window.details.Bottom<window.preparation.Top && window.status.Right<window.details.Left,"Progress details overlap");
                window.cancel.PerformClick();
                Require(!window.preparation.Visible && window.downloadBar.Visible,"Cancel hid the wrong progress");
                window.checking=false;
                window.UpdateStatus("当前已是最新版");
                Require(!window.downloadBar.Visible && window.check.Enabled,"Download progress not cleared");
                Require(worker.Stopped && window.header.Enabled && window.list.Enabled,"Cancel did not restore library");
                window.sessions[dir]=worker;
                window.RefreshRows();
                var row=window.list.Controls[0];
                Require(row.Controls[0].Text=="回到编辑器" && row.ContextMenuStrip.Items[1].Text=="停止工程","Running menu missing");
                window.sessions.Clear();
            }
            for(int i=0;i<14;i++) window.settings.recent.Add(dir+" "+i);
            window.RefreshRows();
            Application.DoEvents();
            Require(window.list.VerticalScroll.Visible && !window.list.HorizontalScroll.Visible,"Wrong project list scrolling");
            bool toolsChecked=false;
            window.BeginInvoke(new Action(()=>{
                var dialog=Application.OpenForms.Cast<Form>().Single(form=>form.Text=="插件与外部工具");
                window.UpdateStatus("检查更新超时，请检查网络或系统代理后重试。");
                var label=window.updateLabel;
                Require(label.Text==window.updateText.Text &&
                    TextRenderer.MeasureText(label.Text,label.Font,new Size(label.Width,Int32.MaxValue),
                        TextFormatFlags.WordBreak).Height<=label.Height,"Tools update message clipped");
                var panels=dialog.Controls.OfType<Panel>().ToArray();
                var labels=panels.SelectMany(p=>p.Controls.OfType<Label>()).ToArray();
                var heading=labels.Single(l=>l.Text=="应用更新");
                var version=labels.Single(l=>l.Text=="VidBricks "+DisplayVersion());
                Require(!heading.Bounds.IntersectsWith(version.Bounds) && version.Parent.ClientRectangle.Contains(version.Bounds),
                    "Version covers the update heading or exceeds the panel");
                string tag=Environment.GetEnvironmentVariable("VIDBRICKS_TEST_TAG");
                if(!String.IsNullOrEmpty(tag)) Require(version.Text.Contains(tag),"Missing preview build identifier");
                var buttons=panels.SelectMany(p=>p.Controls.OfType<Button>()).Select(b=>b.Text).ToList();
                var renderer=panels.Single(p=>p.Dock==DockStyle.Top);
                toolsChecked=buttons.Contains("复制 CLI 路径") && buttons.Contains("导出 Codex 插件 ZIP") && buttons.Contains("下载并安装") &&
                    buttons.Contains("准备离线渲染") && buttons.Contains("导入离线包") &&
                    renderer.Controls.OfType<Button>().All(b=>renderer.ClientRectangle.Contains(b.Bounds));
                using(var image=new Bitmap(dialog.Width,dialog.Height)) {
                    dialog.DrawToBitmap(image,new Rectangle(Point.Empty,dialog.Size));
                    image.Save(Path.Combine(output,"windows-library-tools.png"),System.Drawing.Imaging.ImageFormat.Png);
                }
                dialog.Close();
            }));
            actions.Single(b=>b.AccessibleName=="插件与工具").PerformClick();
            Require(toolsChecked,"Missing plugin or update controls");
            window.Close();
        }
        try {
            CheckScaledLayout(output,1.25f,"en");
            CheckScaledLayout(output,1.5f,"zh");
            CheckScaledLayout(output,2f,"en");
        } finally { Theme.UseScreenScale(); }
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
        Library.TestWorkspace();
        Library.TestDownload();
        Task.Run(new System.Func<Task>(Library.TestRelease)).GetAwaiter().GetResult();
        Library.TestLibrary(args[0]);
        Console.WriteLine("Windows library layout and interactions OK");
    }
}
