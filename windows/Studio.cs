using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Library : Form
{
    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Theme.UseScreenScale();
        using(var instance=new Mutex(false,@"Local\VidBricks.Library"))
        using(var reopen=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\VidBricks.Reopen")) {
            bool owner;
            try { owner=instance.WaitOne(0); } catch(AbandonedMutexException) { owner=true; }
            if(!owner) { reopen.Set(); return; }
            try {
                using(var window=new Library(Preferences.Load())) {
                    var handle=window.Handle;
                    var listener=ThreadPool.RegisterWaitForSingleObject(reopen,(s,timeout)=>{
                        try { window.BeginInvoke(new Action(window.Restore)); } catch(InvalidOperationException) {}
                    },null,Timeout.Infinite,false);
                    try { Application.Run(window); } finally { listener.Unregister(null); }
                }
            } catch(Exception ex) { MessageBox.Show(ex.Message,Language.T("无法启动工程库", "Cannot open library")); }
            finally { instance.ReleaseMutex(); }
        }
    }

    readonly Preferences settings;
    readonly Dictionary<string,Workspace> sessions=new Dictionary<string,Workspace>(StringComparer.OrdinalIgnoreCase);
    readonly Panel header=new Surface(), list=new Surface(), footer=new Surface();
    readonly ToolTip hint=new ToolTip();
    readonly NotifyIcon tray=new NotifyIcon();
    readonly ProgressStrip preparation=new ProgressStrip(Language.T("工程准备进度", "Project progress")), downloadBar=new ProgressStrip(Language.T("应用更新进度", "Update progress"));
    readonly Label updateText=new Label { Visible=false,TextAlign=ContentAlignment.MiddleLeft,AutoEllipsis=true,UseMnemonic=false,ForeColor=Theme.Muted };
    readonly UpdateSwitch automatic=new UpdateSwitch();
    readonly ActionButton check,install,cancel,details;
    readonly TextBox status=new TextBox { ReadOnly=true,AutoSize=false,BorderStyle=BorderStyle.None };
    string statusMessage="";
    Workspace current;
    bool quitting,failed,targeted;
    static readonly string Documents=Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);

    internal Library(Preferences preferences)
    {
        settings=preferences;
        Language.English=settings.language=="en";
        AutoScaleMode=AutoScaleMode.None;
        var iconFile=Path.Combine(Workspace.Root,"Studio.ico");
        try { Icon=new Icon(iconFile,128,128); }
        catch(Exception) { Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
        Font=new Font(Theme.BodyFamily,12.75f*Theme.Scale,GraphicsUnit.Pixel);
        BackColor=Theme.Paper;
        ForeColor=Theme.Ink;
        StartPosition=FormStartPosition.CenterScreen;
        // Fit the entire frame, including the system title bar, above the
        // taskbar. A constrained top-level window can be smaller than the
        // value assigned to ClientSize, even after the handle is created.
        var area=Screen.FromPoint(Cursor.Position).WorkingArea;
        var preferred=SizeFromClientSize(Theme.Box(0,0,720,452).Size);
        MinimumSize=SizeFromClientSize(Theme.Box(0,0,480,310).Size);
        Size=new Size(Math.Min(area.Width,preferred.Width),Math.Min(area.Height,preferred.Height));
        DoubleBuffered=true;
        var logoPath=Path.Combine(Workspace.Root,"Studio.png");
        var logo=File.Exists(logoPath)?Image.FromFile(logoPath):Icon.ToBitmap();
        header.Disposed+=(s,e)=>logo.Dispose();
        header.Height=Theme.Px(144);
        header.Dock=DockStyle.Top;
        header.Paint+=(s,e)=>{Theme.Prepare(e.Graphics); Theme.Header(e.Graphics,HeaderWidth,logo);};
        var toolsButton=new ActionButton("",Tools);
        var newButton=new ActionButton("",Create,"new");
        var openButton=new ActionButton("",Choose,"open");
        newButton.TabIndex=1;openButton.TabIndex=2;toolsButton.TabIndex=3;
        list.AutoScroll=true;
        int inset=Theme.Px(24), foot=Theme.Px(56);
        list.SetBounds(inset,header.Height,ClientSize.Width-2*inset,ClientSize.Height-header.Height-foot);
        list.Anchor=AnchorStyles.Top|AnchorStyles.Left|AnchorStyles.Right|AnchorStyles.Bottom;
        list.Paint+=(s,e)=>{
            if(settings.recent.Count==0) {
                Theme.Prepare(e.Graphics);
                Theme.Empty(e.Graphics,LogicalWidth-48,(int)(list.ClientSize.Height/Theme.Scale));
            }
        };
        list.Resize+=(s,e)=>SizeRows();
        footer.SetBounds(0,ClientSize.Height-foot,ClientSize.Width,foot);
        footer.Anchor=AnchorStyles.Left|AnchorStyles.Right|AnchorStyles.Bottom;
        footer.Paint+=(s,e)=>{
            Theme.Prepare(e.Graphics);
            Theme.Footer(e.Graphics,LogicalWidth,failed,current!=null);
        };
        footer.Resize+=(s,e)=>LayoutFooter();
        status.BackColor=BackColor;
        status.ForeColor=ForeColor;
        updateText.Font=new Font(Font.FontFamily,12f*Theme.Scale,GraphicsUnit.Pixel);
        footer.Controls.AddRange(new Control[]{status,preparation,updateText,downloadBar});
        automatic.Checked=settings.autoUpdate;
        automatic.CheckedChanged+=(s,e)=>{
            settings.autoUpdate=automatic.Checked;
            Persist();
            if(automatic.Checked) CheckUpdate(true);
        };

        footer.Controls.Add(automatic);
        check=AddButton(footer,"",()=>CheckUpdate(false),626,15,71,26);
        install=AddButton(footer,"",()=>CheckUpdate(true,true),583,54,113,26);
        cancel=AddButton(footer,"",Cancel,645,15,52,26);
        details=AddButton(footer,"",()=>ShowProjectDetails(Clipboard.SetText),24,15,68,26);
        install.Visible=cancel.Visible=details.Visible=false;
        status.TabIndex=0;
        details.TabIndex=1;
        cancel.TabIndex=2;
        automatic.TabIndex=3;
        check.TabIndex=4;
        install.TabIndex=5;
        Controls.AddRange(new Control[]{header,list,footer});
        AllowDrop=true;
        DragEnter+=(s,e)=>{
            targeted=current==null && e.Data.GetDataPresent(DataFormats.FileDrop);
            e.Effect=targeted?DragDropEffects.Copy:DragDropEffects.None;
            Invalidate();
        };
        DragLeave+=(s,e)=>{targeted=false; Invalidate();};
        DragDrop+=(s,e)=>{
            targeted=false; Invalidate();
            var files=e.Data.GetData(DataFormats.FileDrop) as string[];
            if(files!=null && files.Length==1) Open(files[0],true);
            else Status(Language.T("请一次拖入一个工程文件夹或工程清单。", "Drop one project folder or manifest at a time."),true);
        };
        tray.Text="VidBricks";
        tray.Icon=Icon;
        tray.DoubleClick+=(s,e)=>Restore();
        tray.ContextMenuStrip=new ContextMenuStrip();
        tray.ContextMenuStrip.Items.Add(Language.T("显示工程库", "Show library"),null,(s,e)=>Restore());
        tray.ContextMenuStrip.Items.Add(Language.T("退出", "Quit"),null,(s,e)=>Quit());
        var language=new LanguagePicker {
            AccessibleName="Language / 语言", TabIndex=0,Width=Theme.Px(112)
        };
        language.Items.AddRange(new object[]{"简体中文","English"});
        language.SelectedIndex=Language.English?1:0;
        // A resize can move the actions between rows. Position both axes in
        // one layout pass instead of mixing right anchors with manual offsets.
        header.Layout+=(s,e)=>{
            var layout=new Theme.HeaderLayout(HeaderWidth);
            newButton.Bounds=layout.CreateBounds;
            openButton.Bounds=layout.OpenBounds;
            toolsButton.Bounds=layout.ToolsBounds;
            language.Location=layout.LanguageLocation(language.Height);
        };
        header.Controls.AddRange(new Control[]{language,newButton,openButton,toolsButton});
        Action refreshLanguage=()=>{
            toolsButton.Text=toolsButton.AccessibleName=Language.T("插件与工具", "Tools");
            newButton.Text=newButton.AccessibleName=Language.T("新建工程", "New");
            openButton.Text=openButton.AccessibleName=Language.T("打开工程", "Open");
            hint.SetToolTip(newButton,newButton.Text+"  Ctrl+N");
            hint.SetToolTip(openButton,openButton.Text+"  Ctrl+O");
            check.Text=check.AccessibleName=Language.T("检查更新", "Updates");
            install.Text=install.AccessibleName=Language.T("立即下载并安装", "Install update");
            cancel.Text=cancel.AccessibleName=Language.T("取消", "Cancel");
            details.Text=Language.T("详情","Details");
            details.AccessibleName=Language.T("工程详情","Project details");
            Text=Language.T("工程库", "Project library");
            header.AccessibleName=Language.T("VidBricks · 拖入工程文件夹或工程清单", "VidBricks · Drop a project folder or manifest");
            list.AccessibleName=Language.T("最近使用", "Recent projects");
            status.AccessibleName=Language.T("工程状态", "Project status");
            preparation.AccessibleName=Language.T("工程准备进度","Project progress");
            downloadBar.AccessibleName=Language.T("应用更新进度","Update progress");
            automatic.AccessibleName=Language.T("自动检查并安装 GitHub 最新稳定版","Automatically install stable updates from GitHub");
            hint.SetToolTip(automatic,automatic.AccessibleName);
            tray.ContextMenuStrip.Items[0].Text=Language.T("显示工程库","Show library");
            tray.ContextMenuStrip.Items[1].Text=Language.T("退出","Quit");
            header.Invalidate();
            automatic.Invalidate();
            LayoutFooter();
            list.Invalidate();
        };
        refreshLanguage();
        language.SelectedIndexChanged+=(s,e)=>{
            Language.English=language.SelectedIndex==1;
            settings.language=Language.English?"en":"zh";
            refreshLanguage();
            RefreshRows();
            if(!failed) Status(Language.T("新开的编辑器窗口将使用简体中文。","New editor windows will open in English."));
            Persist();
        };
        Status(Language.T("选择工程文件夹后，VidBricks 会在内置窗口或浏览器中打开编辑器。", "Choose a project folder to open the editor in the embedded window or browser."));
        RefreshRows();
        Shown+=async (s,e)=>{
            LayoutFooter();
            ScheduleUpdates();
            if(!settings.firstRun) return;
            var demo=Path.Combine(Documents,"studio-demo");
            if(await Task.Run(()=>File.Exists(Path.Combine(demo,"vidbricks-project.json"))) &&
                !IsDisposed && settings.recent.Count==0) {
                settings.recent.Add(demo);
                RefreshRows();
            }
        };
    }

    int LogicalWidth { get { return (int)Math.Round(ClientSize.Width/Theme.Scale); } }
    int HeaderWidth { get { return (int)Math.Round(header.ClientSize.Width/Theme.Scale); } }

    internal static ActionButton AddButton(Control parent,string text,Action action,int x,int y,int w,int h,string style="")
    {
        var button=new ActionButton(text,action,style);
        button.Bounds=Theme.Box(x,y,w,h);
        parent.Controls.Add(button);
        button.Anchor=AnchorStyles.Top|AnchorStyles.Right;
        return button;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if(targeted) using(var p=new Pen(Theme.Blue,Theme.Px(3))) e.Graphics.DrawRectangle(p,1,1,ClientSize.Width-3,ClientSize.Height-3);
    }

    void LayoutFooter()
    {
        int right=LogicalWidth-24;
        bool busy=current!=null;
        cancel.Visible=busy;
        check.Left=Theme.Px(right-71);
        int switchWidth=Language.English?124:102;
        automatic.Bounds=Theme.Box(right-81-switchWidth,14,switchWidth,28);
        right-=93+switchWidth;
        // The install action belongs to the update row. A project can still
        // need space for progress, details and cancellation at the same time.
        install.Bounds=Theme.Box(LogicalWidth-137,checking?45:54,113,26);
        install.Enabled=!checking;
        updateText.Bounds=Theme.Box(24,49,LogicalWidth-48-(install.Visible?121:0),checking?22:36);
        downloadBar.Bounds=Theme.Box(24,73,LogicalWidth-48,6);
        if(busy) { cancel.Left=Theme.Px(right-52); right-=62; }
        if(busy) preparation.Bounds=Theme.Box(24,35,right-24,6);
        int left=busy?24:48;
        bool clipped=TextRenderer.MeasureText(status.Text,status.Font,Size.Empty,
            TextFormatFlags.SingleLine|TextFormatFlags.NoPrefix).Width>Theme.Px(right-left);
        bool show=statusMessage.Length>0 && (failed || clipped || status.Text!=statusMessage);
        details.Visible=show;
        if(show) {
            details.Bounds=Theme.Box(right-68,busy?6:15,68,26);
            right-=76;
        }
        status.Bounds=Theme.Box(left,busy?10:18,right-left,22);
        footer.Invalidate();
    }

    void Status(string text,bool error=false)
    {
        failed=error;
        statusMessage=Workspace.DisplayStatus(text);
        status.Text=statusMessage.TrimStart().Split(new[]{'\r','\n'},2)[0];
        hint.SetToolTip(status,status.Text);
        LayoutFooter();
    }

    void ProjectProgress(Reply msg)
    {
        preparation.ShowProgress(true,msg.percent);
        Status(msg.progress+(msg.percent.HasValue?"  "+msg.percent+"%":""));
    }

    void Busy(Workspace w)
    {
        current=w;
        preparation.ShowProgress(w!=null);
        header.Enabled=list.Enabled=w==null;
        LayoutFooter();
    }

    void Persist()
    {
        try { settings.Save(); }
        catch(Exception ex) { Status(Language.T("无法保存设置：", "Cannot save preferences: ")+ex.Message,true); }
    }

    void SizeRows()
    {
        // Reserve the scrollbar before WinForms computes the scrollable bounds.
        int width=list.Width;
        if(list.AutoScrollMinSize.Height>list.Height) width-=SystemInformation.VerticalScrollBarWidth;
        foreach(Control row in list.Controls) row.Width=Math.Max(0,width);
        list.Invalidate(true);
    }

    void RefreshRows()
    {
        list.SuspendLayout();
        list.AutoScrollPosition=Point.Empty;
        while(list.Controls.Count>0) {
            hint.SetToolTip(list.Controls[0],null);
            list.Controls[0].Dispose();
        }
        int y=0;
        foreach(string dir in settings.recent) {
            bool live=sessions.ContainsKey(dir);
            var card=new Surface { Bounds=Theme.Box(0,y,672,66), AccessibleName=dir,
                Anchor=AnchorStyles.Top|AnchorStyles.Left|AnchorStyles.Right };
            var name=Path.GetFileName(dir.TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar));
            if(String.IsNullOrEmpty(name)) name=dir;
            card.DoubleClick+=(s,e)=>Open(dir);
            card.Paint+=(s,e)=>{
                Theme.Prepare(e.Graphics);
                Theme.Card(e.Graphics,(int)Math.Round(card.Width/Theme.Scale),name,dir,live);
            };
            hint.SetToolTip(card,dir);
            int w=live?96:58;
            var action=AddButton(card,live?Language.T("回到编辑器", "Editor"):Language.T("打开", "Open"),()=>Open(dir),614-w,18,w,30,"row");
            action.BackColor=Theme.Row;
            action.AccessibleName=action.Text+" · "+name;
            action.AccessibleDescription=dir;
            var menu=new ContextMenuStrip();
            menu.Items.Add(Language.T("在资源管理器中显示", "Show in Explorer"),null,(s,e)=>Reveal(dir));
            if(live) menu.Items.Add(Language.T("停止工程", "Stop project"),null,(s,e)=>Stop(dir));
            else menu.Items.Add(Language.T("从列表移除", "Remove from list"),null,(s,e)=>{
                settings.recent.Remove(dir); settings.entries.Remove(dir); Persist(); RefreshRows();
            });
            if(live) menu.Items.Add(Language.T("重新打开编辑器", "Reopen editor"),null,async (s,e)=>{
                Workspace target;
                if(current!=null || !sessions.TryGetValue(dir,out target)) return;
                if(target.Url!=null && target.Url.StartsWith("file:",StringComparison.OrdinalIgnoreCase)) { ShowStudio(target); return; }
                bool free=false;
                try {
                    using(var client=new System.Net.WebClient()) {
                        client.Proxy=null;
                        free=await client.DownloadStringTaskAsync(new Uri(new Uri(target.Url),"/editor-status"))=="free";
                    }
                } catch(System.Net.WebException) {}
                Workspace active;
                if(current!=null || !sessions.TryGetValue(dir,out active) || active!=target) return;
                if(free) ShowStudio(target.Url);
                else Open(dir,false);
            });
            card.ContextMenuStrip=menu;
            card.Disposed+=(s,e)=>menu.Dispose();
            var more=AddButton(card,Language.T("更多操作", "More actions"),()=>menu.Show(card,card.Width-Theme.Px(48),Theme.Px(48)),621,17,36,32,"more");
            more.BackColor=Theme.Row;
            more.AccessibleName=more.Text+" · "+name;
            hint.SetToolTip(more,more.AccessibleName);
            list.Controls.Add(card);
            y+=74;
        }
        list.AutoScrollMinSize=new Size(0,Theme.Px(y));
        SizeRows();
        list.ResumeLayout(true);
    }

    void Choose()
    {
        if(current!=null) return;
        using(var dialog=new FolderBrowserDialog { Description=Language.T("选择包含工程清单的文件夹。旧工程将另存为可编辑副本。", "Choose a project folder with a manifest. Legacy projects are converted to separate copies."),
            SelectedPath=Documents,ShowNewFolderButton=false })
            if(dialog.ShowDialog(this)==DialogResult.OK) Open(dialog.SelectedPath);
    }

    void Create()
    {
        if(current!=null) return;
        using(var dialog=new SaveFileDialog { Title=Language.T("新建视频工程", "New video project"),InitialDirectory=Documents,
            FileName=Language.T("我的视频工程", "My video"),AddExtension=false,OverwritePrompt=false,RestoreDirectory=true })
            if(dialog.ShowDialog(this)==DialogResult.OK) {
                var size=ChooseCanvasSize();
                if(size!=null) Launch(dialog.FileName,"new",size);
            }
    }

    async void Open(string input,bool drop=false)
    {
        if(current!=null) return;
        var worker=new Workspace();
        Busy(worker);
        Status(Language.T("正在检查工程…", "Checking project…"));
        try {
            string dir=await Task.Run(()=>{
                string path=Path.GetFullPath(input);
                if(drop && File.Exists(path)) {
                    var name=Path.GetFileName(path);
                    if(!String.Equals(name,"package.json",StringComparison.OrdinalIgnoreCase) &&
                       !String.Equals(name,"vidbricks-project.json",StringComparison.OrdinalIgnoreCase) && !name.EndsWith("-agent-project.json",StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException(Language.T("请拖入工程文件夹、package.json 或 vidbricks-project.json。", "Drop a project folder, package.json or vidbricks-project.json."));
                    path=Path.GetDirectoryName(path);
                }
                return path.Length>Path.GetPathRoot(path).Length ? path.TrimEnd('\\') : path;
            });
            if(worker.Stopped) return;
            Workspace live;
            if(sessions.TryGetValue(dir,out live)) {
                if(live.Url!=null && live.Url.StartsWith("file:",StringComparison.OrdinalIgnoreCase)) {
                    ShowStudio(live);
                    return;
                }
                var handle=await Task.Run(()=>FindEditor(live.Url));
                Workspace active;
                if(worker.Stopped || !sessions.TryGetValue(dir,out active) || active!=live) return;
                if(handle==IntPtr.Zero) Status(Language.T("未找到原标签页。如果已关闭，请在更多操作中选择「重新打开编辑器」。","Tab not found. If closed, choose Reopen editor in More actions."),true);
                else {
                    if(IsIconic(handle)) ShowWindowAsync(handle,9);
                    for(int i=0;i<20 && IsIconic(handle);i++) await Task.Delay(50);
                    if(worker.Stopped || !sessions.TryGetValue(dir,out active) || active!=live) return;
                    SetForegroundWindow(handle);
                    await Task.Delay(100);
                    if(IsIconic(handle) || GetForegroundWindow()!=handle || await Task.Run(()=>FindEditor(live.Url,true))!=handle) {
                        Status(Language.T("未能切回工程，请重试。","Could not focus the editor. Please retry."),true);
                        return;
                    }
                    Status(Language.T("已回到当前工程。","Returned to the project."));
                }
                return;
            }
            var plan=await worker.Run("inspect",dir);
            if(worker.Stopped) return;
            string title=plan.migrate ? Language.T("将旧工程转换为可编辑副本？","Convert this legacy project to a copy?")
                : Language.T("打开“", "Open “")+Path.GetFileName(dir)+Language.T("”？","”?");
            string message=dir+"\r\n\r\n"+plan.layers+Language.T(" 个图层。"," layers. ")+
                (plan.migrate ? Language.T("原件保留在原位置，副本包含素材和转换报告。","The original stays in place. The copy includes assets and a conversion report.")
                              : Language.T("画面组件将在浏览器中运行。请只打开来源可信的工程。","Drawing components run in your browser. Open only trusted projects."));
            string accept=plan.migrate ? Language.T("另存副本…","Save a copy…") : Language.T("信任并打开","Trust and open");
            if(!Confirm(title,message,accept)) { Status(Language.T("已取消，未打开工程。","Cancelled. Project was not opened.")); return; }
            if(!plan.migrate) { Launch(dir,"open",""); return; }
            using(var dialog=new SaveFileDialog {
                Title=Language.T("转换并打开 · 请在原工程外选择新目录","Convert and open · Choose a new folder outside the original"),
                InitialDirectory=Path.GetDirectoryName(dir)??Documents, FileName=Path.GetFileName(dir)+" - VidBricks",
                AddExtension=false,OverwritePrompt=false,RestoreDirectory=true
            }) {
                if(dialog.ShowDialog(this)!=DialogResult.OK) {
                    Status(Language.T("已取消转换，原件未改动。","Conversion cancelled. Original unchanged.")); return;
                }
                Launch(dialog.FileName,"migrate",dir);
            }
        } catch(Exception ex) { if(current==worker) Status(ex.Message,true); }
        finally {
            if(current==worker) Busy(null);
            worker.Dispose();
        }
    }

    async void Launch(string dir,string mode,string entry)
    {
        using(var worker=new Workspace()) {
            Busy(worker);
            Status(mode=="new"?Language.T("正在创建空白工程…", "Creating blank project…"):Language.T("正在准备工程…", "Preparing project…"));
            try {
                await worker.Run(mode,dir,entry,msg=>{
                    if(msg.legacyChoice && current==worker) {
                        var choice=LegacyChoice(msg);
                        if(choice==DialogResult.Yes || choice==DialogResult.No) worker.ChooseLegacy(choice==DialogResult.Yes);
                        else {
                            worker.Stop();
                            Status(Language.T("已取消，未打开工程。","Cancelled. Project was not opened."));
                        }
                        return;
                    }
                    if(msg.progress!=null && current==worker) ProjectProgress(msg);
                    if(msg.fileResponse!=null) {
                        if(worker.WebView!=null) worker.WebView.Receive(msg.fileResponse);
                        return;
                    }
                    if(msg.fileTransport!=null && worker.Url==null) {
                        if((msg.fileTransport.transport!="file-bearer" && msg.fileTransport.transport!="desktop") || String.IsNullOrEmpty(msg.fileTransport.token) ||
                           !Workspace.FileBrowserUrl(msg.fileTransport.browserUrl))
                            throw new InvalidDataException(Language.T("文件编辑器地址无效。", "Invalid file editor URL."));
                        worker.Url=msg.fileTransport.browserUrl;
                        worker.FileTransportToken=msg.fileTransport.token;
                        sessions[dir]=worker;
                        Busy(null);
                        settings.recent.RemoveAll(p=>String.Equals(p,dir,StringComparison.OrdinalIgnoreCase));
                        settings.recent.Insert(0,dir);
                        settings.entries.Remove(dir);
                        RefreshRows();
                        ShowStudio(worker);
                        Persist();
                        return;
                    }
                    if(msg.ready==null || worker.Url!=null) return;
                    if(!Workspace.StudioUrl(msg.ready))
                        throw new InvalidDataException(Language.T("编辑器地址无效。", "Invalid editor URL."));
                    worker.Url=msg.ready;
                    sessions[dir]=worker;
                    Busy(null);
                    settings.recent.RemoveAll(p=>String.Equals(p,dir,StringComparison.OrdinalIgnoreCase));
                    settings.recent.Insert(0,dir);
                    settings.entries.Remove(dir);
                    RefreshRows();
                    ShowStudio(msg.ready);
                    Persist();
                });
                if(!worker.Stopped && (current==worker || current==null))
                    Status(worker.Url==null?Language.T("打开失败，请检查工程是否完整。", "Cannot open project. Check the project files."):Language.T("工程已关闭。", "Project closed."),worker.Url==null);
            } catch(Exception ex) { if(!worker.Stopped && (current==worker || current==null)) Status(ex.Message,true); }
            finally {
                if(current==worker) Busy(null);
                Workspace session;
                if(sessions.TryGetValue(dir,out session) && session==worker) { sessions.Remove(dir); RefreshRows(); }
            }
        }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    delegate bool WindowVisitor(IntPtr hwnd, IntPtr data);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visit,IntPtr data);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd,int cmd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    static extern int GetClassName(IntPtr hwnd,System.Text.StringBuilder buffer,int length);
    [System.Runtime.InteropServices.DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint objectId,ref Guid iid,
        [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Interface)] out Accessibility.IAccessible root);

    // Search the browser's tab strip without entering page documents.
    static bool ActivateTab(Accessibility.IAccessible node,string marker,int depth,ref int budget,bool verify)
    {
        if(depth>24 || --budget<0) return false;
        int role=Convert.ToInt32(node.get_accRole(0));
        if(role==(int)AccessibleRole.Document) return false;
        if(role==(int)AccessibleRole.PageTab) {
            if(!(node.get_accName(0)??"").EndsWith(marker,StringComparison.Ordinal)) return false;
            bool selected=(Convert.ToInt32(node.get_accState(0)) & (int)AccessibleStates.Selected)!=0;
            if(verify) return selected;
            if(!selected) node.accDoDefaultAction(0);
            return true;
        }
        int count=node.accChildCount;
        for(int i=1;i<=count && budget>0;i++) {
            try {
                var child=node.get_accChild(i) as Accessibility.IAccessible;
                if(child!=null && ActivateTab(child,marker,depth+1,ref budget,verify)) return true;
            } catch(Exception) { /* Tab closed during enumeration. */ }
        }
        return false;
    }
    static IntPtr FindEditor(string url,bool verify=false)
    {
        string marker=" · VidBricks #"+new Uri(url).Port;
        IntPtr found=IntPtr.Zero;
        EnumWindows((hwnd,data)=>{
            if(!IsWindowVisible(hwnd)) return true;
            var name=new System.Text.StringBuilder(128);
            GetClassName(hwnd,name,name.Capacity);
            if(name.ToString()!="Chrome_WidgetWin_1" && name.ToString()!="MozillaWindowClass") return true;
            try {
                var iid=typeof(Accessibility.IAccessible).GUID;
                Accessibility.IAccessible root;
                int budget=2000;
                if(AccessibleObjectFromWindow(hwnd,0xfffffffc,ref iid,out root)==0 && ActivateTab(root,marker,0,ref budget,verify)) {
                    found=hwnd;
                    return false;
                }
            } catch(Exception) { /* Browser accessibility unavailable. */ }
            return true;
        },IntPtr.Zero);
        return found;
    }

    void ShowStudio(Workspace worker)
    {
        if(worker!=null && !String.IsNullOrEmpty(worker.FileTransportToken)) {
            try {
                if(worker.WebView!=null && !worker.WebView.IsClosed) worker.WebView.Focus();
                else worker.WebView=WebView2Host.Open(this,worker,worker.Url);
                Status(Language.T("编辑器已在 VidBricks 内置窗口打开。", "The editor opened in the embedded VidBricks window."));
            } catch(Exception error) {
                worker.Stop();
                var failedPaths=sessions.Where(item=>Object.ReferenceEquals(item.Value,worker)).Select(item=>item.Key).ToArray();
                foreach(var path in failedPaths) sessions.Remove(path);
                RefreshRows();
                Status(error.Message,true);
            }
            return;
        }
        ShowStudio(worker==null?null:worker.Url);
    }

    void ShowStudio(string url)
    {
        try { Process.Start(url); Status(Language.T("编辑器已在默认浏览器打开，可在此切换工程。", "The editor opened in your browser. Switch projects here.")); }
        catch(Exception) { Status(Language.T("无法打开系统浏览器。请设置默认浏览器后重试。", "Cannot open the browser. Set a default browser and try again."),true); }
    }

    void Cancel()
    {
        if(current==null) return;
        current.Stop();
        Busy(null);
        Status(Language.T("操作已取消。已创建的文件会保留，可重新打开。", "Cancelled. Created files are available to reopen."));
    }

    void Stop(string dir)
    {
        Workspace worker;
        if(!sessions.TryGetValue(dir,out worker) || !Confirm(Language.T("停止此工程的编辑器？", "Stop the editor for this project?"),Language.T("请先在编辑器中保存改动。未保存的草稿可能丢失。", "Save changes in the editor first. Unsaved drafts may be lost."),Language.T("停止", "Stop"))) return;
        sessions.Remove(dir);
        worker.Stop();
        RefreshRows();
        Status(Language.T("工程已停止。", "Project stopped."));
    }

    void Restore()
    {
        Show();
        if(WindowState==FormWindowState.Minimized) WindowState=FormWindowState.Normal;
        Activate();
        tray.Visible=false;
    }

    void Quit()
    {
        Restore();
        if((sessions.Count>0 || current!=null) && !Confirm(Language.T("退出并停止应用正在管理的工程？", "Quit and stop managed projects?"),Language.T("请先保存编辑器中的草稿。只关闭窗口不会停止工程。", "Save editor drafts first. Closing the window alone keeps projects running."),Language.T("退出", "Quit"))) return;
        quitting=true;
        Close();
    }

    protected override bool ProcessCmdKey(ref Message msg,Keys key)
    {
        if(key==(Keys.Control|Keys.O)) { Choose(); return true; }
        if(key==(Keys.Control|Keys.N)) { Create(); return true; }
        if(key==(Keys.Control|Keys.Q)) { Quit(); return true; }
        if(key==Keys.Escape && current!=null) { Cancel(); return true; }
        return base.ProcessCmdKey(ref msg,key);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if(!quitting && e.CloseReason==CloseReason.UserClosing) {
            e.Cancel=true;
            Quit();
            return;
        }
        if(current!=null) current.Stop();
        foreach(var worker in sessions.Values) worker.Stop();
        updateCancellation.Cancel();
        updateTimer.Dispose();
        tray.Dispose();
        hint.RemoveAll();
        hint.Dispose();
        base.OnFormClosing(e);
    }
}
