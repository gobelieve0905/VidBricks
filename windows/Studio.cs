using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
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
        using(var instance=new Mutex(false,@"Local\RemotionStudioAgent.Library"))
        using(var reopen=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\RemotionStudioAgent.Reopen")) {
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
            } catch(Exception ex) { MessageBox.Show(ex.Message,"无法启动工程库"); }
            finally { instance.ReleaseMutex(); }
        }
    }

    readonly Preferences settings;
    readonly Dictionary<string,Workspace> sessions=new Dictionary<string,Workspace>(StringComparer.OrdinalIgnoreCase);
    readonly Panel header=new Surface(), list=new Surface(), footer=new Surface();
    readonly ToolTip hint=new ToolTip();
    readonly NotifyIcon tray=new NotifyIcon();
    readonly ProgressStrip preparation=new ProgressStrip("工程准备进度"), downloadBar=new ProgressStrip("应用更新进度");
    readonly Label updateText=new Label { TextAlign=ContentAlignment.MiddleRight,AutoEllipsis=true,UseMnemonic=false,ForeColor=Theme.Muted };
    readonly UpdateSwitch automatic=new UpdateSwitch();
    readonly ActionButton check,install,cancel;
    readonly TextBox status=new TextBox();
    Workspace current;
    bool quitting,failed,targeted;
    static readonly string Documents=Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);

    internal Library(Preferences preferences)
    {
        settings=preferences;
        AutoScaleMode=AutoScaleMode.None;
        using(var g=Graphics.FromHwnd(IntPtr.Zero)) Theme.Scale=g.DpiX/96f;
        Text="工程库";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font=new Font("Microsoft YaHei UI",9.5f);
        BackColor=Theme.Paper;
        ForeColor=Theme.Ink;
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize=Theme.Box(0,0,720,452).Size;
        MinimumSize=SizeFromClientSize(Theme.Box(0,0,710,390).Size);
        DoubleBuffered=true;
        header.AccessibleName="Remotion Studio Agent · 拖入工程文件夹或工程清单";
        list.AccessibleName="最近使用";
        header.Bounds=Theme.Box(0,0,720,144);
        header.Anchor=AnchorStyles.Top|AnchorStyles.Left|AnchorStyles.Right;
        header.Paint+=(s,e)=>{Theme.Prepare(e.Graphics); Theme.Header(e.Graphics,LogicalWidth);};
        header.Resize+=(s,e)=>header.Invalidate();
        AddButton(header,"插件与工具",Tools,403,35,84,25);
        AddButton(header,"新建工程",Create,497,32,93,31,"new");
        AddButton(header,"打开工程",Choose,601,32,95,31,"open");
        list.AutoScroll=true;
        list.Bounds=Theme.Box(24,144,672,252);
        list.Anchor=AnchorStyles.Top|AnchorStyles.Left|AnchorStyles.Right|AnchorStyles.Bottom;
        list.Paint+=(s,e)=>{
            if(settings.recent.Count==0) {
                Theme.Prepare(e.Graphics);
                Theme.Empty(e.Graphics,LogicalWidth-48,(int)(list.ClientSize.Height/Theme.Scale));
            }
        };
        list.Resize+=(s,e)=>SizeRows();
        footer.Bounds=Theme.Box(0,396,720,56);
        footer.Anchor=AnchorStyles.Left|AnchorStyles.Right|AnchorStyles.Bottom;
        footer.Paint+=(s,e)=>{
            Theme.Prepare(e.Graphics);
            Theme.Footer(e.Graphics,LogicalWidth,failed,current!=null);
        };
        footer.Resize+=(s,e)=>LayoutFooter();
        status.ReadOnly=true;
        status.Multiline=true;
        status.BorderStyle=BorderStyle.None;
        status.BackColor=BackColor;
        status.ForeColor=ForeColor;
        status.AccessibleName="工程状态";
        updateText.Font=new Font(Font.FontFamily,8.25f);
        footer.Controls.AddRange(new Control[]{status,preparation,updateText,downloadBar});
        automatic.Checked=settings.autoUpdate;
        automatic.CheckedChanged+=(s,e)=>{
            settings.autoUpdate=automatic.Checked;
            Persist();
            if(automatic.Checked) CheckUpdate(true);
        };
        hint.SetToolTip(automatic,automatic.AccessibleName);
        footer.Controls.Add(automatic);
        check=AddButton(footer,"检查更新",()=>CheckUpdate(false),626,15,71,26);
        install=AddButton(footer,"立即下载并安装",()=>CheckUpdate(true,true),453,15,113,26);
        cancel=AddButton(footer,"取消",Cancel,645,15,52,26);
        install.Visible=cancel.Visible=false;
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
            else Status("请一次拖入一个工程文件夹或工程清单。",true);
        };
        tray.Text="Remotion Studio Agent";
        tray.Icon=Icon;
        tray.DoubleClick+=(s,e)=>Restore();
        tray.ContextMenuStrip=new ContextMenuStrip();
        tray.ContextMenuStrip.Items.Add("显示工程库",null,(s,e)=>Restore());
        tray.ContextMenuStrip.Items.Add("退出",null,(s,e)=>Quit());
        Status("选择工程文件夹，Studio 将在默认浏览器中打开。");
        RefreshRows();
        Shown+=async (s,e)=>{
            LayoutFooter();
            ScheduleUpdates();
            if(!settings.firstRun) return;
            var demo=Path.Combine(Documents,"studio-demo");
            if(await Task.Run(()=>File.Exists(Path.Combine(demo,"remotion-agent-project.json"))) &&
                !IsDisposed && settings.recent.Count==0) {
                settings.recent.Add(demo);
                RefreshRows();
            }
        };
    }

    int LogicalWidth { get { return (int)Math.Round(ClientSize.Width/Theme.Scale); } }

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
        automatic.Bounds=Theme.Box(right-121,14,40,28);
        right-=133;
        if(install.Visible) { install.Left=Theme.Px(right-113); right-=121; }
        int updateWidth=String.IsNullOrEmpty(updateText.Text)?0:Math.Min(184,right-260);
        updateText.Bounds=Theme.Box(right-updateWidth,checking?7:10,updateWidth,checking?24:35);
        downloadBar.Bounds=Theme.Box(right-updateWidth,35,updateWidth,6);
        right-=updateWidth+12;
        if(busy) { cancel.Left=Theme.Px(right-52); right-=62; }
        if(busy) {
            status.Bounds=Theme.Box(24,9,right-24,22);
            preparation.Bounds=Theme.Box(24,35,right-24,6);
        } else {
            status.Bounds=Theme.Box(48,10,right-48,38);
            if(status.GetLineFromCharIndex(status.TextLength)==0) status.Top=Theme.Px(18);
        }
        footer.Invalidate();
    }

    void Status(string text,bool error=false)
    {
        failed=error;
        status.Text=text;
        hint.SetToolTip(status,text);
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
        catch(Exception ex) { Status("无法保存设置："+ex.Message,true); }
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
            var name=Path.GetFileName(dir);
            card.Paint+=(s,e)=>{
                Theme.Prepare(e.Graphics);
                Theme.Card(e.Graphics,(int)Math.Round(card.Width/Theme.Scale),name,dir,live);
            };
            hint.SetToolTip(card,dir);
            int w=live?90:46;
            AddButton(card,live?"回到 Studio":"打开",()=>Open(dir),614-w,21,w,25).BackColor=Theme.Row;
            var menu=new ContextMenuStrip();
            menu.Items.Add("在资源管理器中显示",null,(s,e)=>Reveal(dir));
            if(live) menu.Items.Add("停止工程",null,(s,e)=>Stop(dir));
            else menu.Items.Add("从列表移除",null,(s,e)=>{
                settings.recent.Remove(dir); settings.entries.Remove(dir); Persist(); RefreshRows();
            });
            card.ContextMenuStrip=menu;
            card.Disposed+=(s,e)=>menu.Dispose();
            AddButton(card,"更多操作",()=>menu.Show(card,card.Width-Theme.Px(48),Theme.Px(48)),621,20,34,26,"more").BackColor=Theme.Row;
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
        using(var dialog=new FolderBrowserDialog { Description="选择包含 package.json 的工程文件夹，无需复制或迁移工程。",
            SelectedPath=Documents,ShowNewFolderButton=false })
            if(dialog.ShowDialog(this)==DialogResult.OK) Open(dialog.SelectedPath);
    }

    void Create()
    {
        if(current!=null) return;
        using(var dialog=new SaveFileDialog { Title="新建工程 · 选择分层样板保存位置",InitialDirectory=Documents,
            FileName="我的视频工程",AddExtension=false,OverwritePrompt=false,RestoreDirectory=true })
            if(dialog.ShowDialog(this)==DialogResult.OK) Launch(dialog.FileName,"new","");
    }

    async void Open(string input,bool drop=false)
    {
        if(current!=null) return;
        var worker=new Workspace();
        Busy(worker);
        Status("正在检查工程…");
        try {
            string dir=await Task.Run(()=>{
                string path=Path.GetFullPath(input);
                if(drop && File.Exists(path)) {
                    var name=Path.GetFileName(path);
                    if(!String.Equals(name,"package.json",StringComparison.OrdinalIgnoreCase) &&
                       !String.Equals(name,"remotion-agent-project.json",StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("请拖入工程文件夹、package.json 或 remotion-agent-project.json。");
                    path=Path.GetDirectoryName(path);
                }
                return path.Length>Path.GetPathRoot(path).Length ? path.TrimEnd('\\') : path;
            });
            if(worker.Stopped) return;
            Workspace live;
            if(sessions.TryGetValue(dir,out live)) { ShowStudio(live.Url); return; }
            string entry;
            settings.entries.TryGetValue(dir,out entry);
            Reply plan;
            while(true) {
                plan=await worker.Run("inspect",dir,entry??"");
                if(worker.Stopped) return;
                if(!plan.pick) break;
                Status("请选择工程入口。");
                using(var picker=new OpenFileDialog { InitialDirectory=dir,Title="选择调用 registerRoot 的工程入口",
                    Filter="JavaScript / TypeScript|*.tsx;*.jsx;*.ts;*.js;*.mts;*.mjs;*.cts;*.cjs",RestoreDirectory=true }) {
                    if(picker.ShowDialog(this)!=DialogResult.OK) { Status("已取消，未打开工程。"); return; }
                    string prefix=dir.TrimEnd('\\')+"\\";
                    if(!picker.FileName.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("请选择工程文件夹中的 JavaScript 或 TypeScript 入口文件。");
                    entry=picker.FileName.Substring(prefix.Length);
                    worker.Dispose();
                    worker=new Workspace();
                    Busy(worker);
                }
            }
            string details=dir+"\r\n\r\n"+(plan.install?"需要下载并安装工程依赖，可能更新依赖锁文件。\r\n":"")+
                (plan.editable?"":"此工程未声明精修对象，部分精修功能不可用。\r\n")+"Studio 会运行工程代码，请只打开来源可信的工程。";
            if(!Confirm("打开“"+Path.GetFileName(dir)+"”？",details,plan.install?"安装依赖并打开":"信任并打开")) {
                Status("已取消，未打开工程。"); return;
            }
            Launch(dir,plan.install?"install":"open",entry??"");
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
            Status(mode=="new"?"正在创建分层样板…":"正在准备工程…");
            try {
                await worker.Run(mode,dir,entry,msg=>{
                    if(msg.progress!=null && current==worker) ProjectProgress(msg);
                    if(msg.ready==null || worker.Url!=null) return;
                    if(!Regex.IsMatch(msg.ready,@"\Ahttp://localhost:[0-9]+/[\w-]*#remotion-agent=[a-f0-9]{64}\z"))
                        throw new InvalidDataException("Studio 地址无效。");
                    worker.Url=msg.ready;
                    sessions[dir]=worker;
                    Busy(null);
                    settings.recent.RemoveAll(p=>String.Equals(p,dir,StringComparison.OrdinalIgnoreCase));
                    settings.recent.Insert(0,dir);
                    if(entry.Length==0) settings.entries.Remove(dir); else settings.entries[dir]=entry;
                    RefreshRows();
                    ShowStudio(msg.ready);
                    Persist();
                });
                if(!worker.Stopped && (current==worker || current==null))
                    Status(worker.Url==null?"打开失败，请检查工程是否完整。":"工程已关闭。",worker.Url==null);
            } catch(Exception ex) { if(!worker.Stopped && (current==worker || current==null)) Status(ex.Message,true); }
            finally {
                if(current==worker) Busy(null);
                Workspace session;
                if(sessions.TryGetValue(dir,out session) && session==worker) { sessions.Remove(dir); RefreshRows(); }
            }
        }
    }

    void ShowStudio(string url)
    {
        try { Process.Start(url); Status("Studio 已在默认浏览器打开。可随时从这里切换工程。"); }
        catch(Exception) { Status("无法打开系统浏览器。请设置默认浏览器后重试。",true); }
    }

    void Cancel()
    {
        if(current==null) return;
        current.Stop();
        Busy(null);
        Status("操作已取消。已创建的文件会保留，可重新打开。");
    }

    void Stop(string dir)
    {
        Workspace worker;
        if(!sessions.TryGetValue(dir,out worker) || !Confirm("停止此工程的 Studio？","请先在浏览器中保存改动。未保存的草稿可能丢失。","停止")) return;
        sessions.Remove(dir);
        worker.Stop();
        RefreshRows();
        Status("工程已停止。");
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
        if((sessions.Count>0 || current!=null) && !Confirm("退出并停止应用正在管理的工程？","请先保存 Studio 中的草稿。只关闭窗口不会停止工程。","退出")) return;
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
        if(!quitting && e.CloseReason==CloseReason.UserClosing && (current!=null || sessions.Count>0)) {
            e.Cancel=true;
            tray.Visible=true;
            Hide();
            tray.ShowBalloonTip(2500,"工程仍在运行","双击托盘图标回到工程库，右键可退出。",ToolTipIcon.Info);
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
