using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

internal sealed partial class Library
{
    Reply lastConnections;
    bool managing;
    string clientStatus="";
    Form projectDetails;

    // Keep a snapshot available even if the project reports new progress.
    // The owned window leaves Cancel and the independent update controls usable.
    void ShowProjectDetails(Action<string> copy)
    {
        string snapshot=statusMessage;
        if(projectDetails!=null) {
            if((string)projectDetails.Tag==snapshot) { projectDetails.Activate(); return; }
            projectDetails.Close();
        }
        var area=Screen.FromControl(this).WorkingArea;
        int w=Math.Min(540,Math.Max(310,(int)(area.Width/Theme.Scale)-48));
        int h=Math.Min(330,Math.Max(164,(int)(area.Height/Theme.Scale)-84));
        var box=Sheet(details.AccessibleName,w,h);
        projectDetails=box;
        box.Tag=snapshot;
        box.StartPosition=FormStartPosition.Manual;
        box.Location=new Point(Math.Max(area.Left,Math.Min(area.Right-box.Width,Left+(Width-box.Width)/2)),
            Math.Max(area.Top,Math.Min(area.Bottom-box.Height,Top+(Height-box.Height)/2)));
        var body=new TextBox {
            AccessibleName=box.Text,ReadOnly=true,Multiline=true,ScrollBars=ScrollBars.Vertical,
            BorderStyle=BorderStyle.None,BackColor=Theme.Paper,ForeColor=Theme.Ink,
            Text=snapshot.Replace("\r\n","\n").Replace('\r','\n').Replace("\n","\r\n"),
            Bounds=Theme.Box(22,20,w-44,h-88)
        };
        box.Controls.Add(body);
        var feedback=Caption(box,"",h-58,46);
        feedback.Width=Theme.Px(w-206);
        AddButton(box,Language.T("复制","Copy"),()=>{
            try {
                copy(snapshot);
                feedback.Text=Language.T("已复制","Copied");
            } catch(System.Runtime.InteropServices.ExternalException) {
                body.Focus();
                body.SelectAll();
                feedback.Text=Language.T("请按 Ctrl+C 复制","Press Ctrl+C to copy");
            }
        },w-176,h-50,72,30);
        box.CancelButton=AddButton(box,Language.T("关闭","Close"),box.Close,w-94,h-50,72,30,"primary");
        box.ActiveControl=body;
        box.FormClosed+=(s,e)=>{projectDetails=null;};
        box.Show(this);
        body.Select(0,0);
    }

    internal static string DisplayVersion()
    {
        var assembly=typeof(Library).Assembly;
        var info=Attribute.GetCustomAttribute(assembly,typeof(System.Reflection.AssemblyInformationalVersionAttribute))
            as System.Reflection.AssemblyInformationalVersionAttribute;
        return info!=null && !String.IsNullOrWhiteSpace(info.InformationalVersion)
            ? info.InformationalVersion : assembly.GetName().Version.ToString();
    }

    Form Sheet(string title,int w,int h)
    {
        return new Form {
            Text=title,Font=Font,ForeColor=Theme.Ink,BackColor=Theme.Paper,AutoScaleMode=AutoScaleMode.None,
            ClientSize=Theme.Box(0,0,w,h).Size,FormBorderStyle=FormBorderStyle.FixedDialog,
            ShowInTaskbar=false,ShowIcon=false,MaximizeBox=false,MinimizeBox=false,StartPosition=FormStartPosition.CenterParent
        };
    }

    static Label Caption(Control parent,string text,int y,int height,bool heading=false)
    {
        var label=new Label {
            Text=text,UseMnemonic=false,AutoEllipsis=true,ForeColor=heading?Theme.Ink:Theme.Muted,
            Bounds=Theme.Box(22,y,(int)(parent.ClientSize.Width/Theme.Scale)-44,height),
            TextAlign=ContentAlignment.MiddleLeft
        };
        if(heading) label.Font=new Font(parent.Font,FontStyle.Bold);
        parent.Controls.Add(label);
        return label;
    }

    string ChooseCanvasSize()
    {
        using(var box=Sheet(Language.T("画布尺寸","Canvas size"),400,242)) {
            var sizes=new[]{"640x360","1920x1080","1080x1920","1080x1080","1080x1350","3840x2160"};
            var ratios=new[]{"16:9","16:9","9:16","1:1","4:5","16:9"};
            var preset=new ComboBox {DropDownStyle=ComboBoxStyle.DropDownList,Bounds=Theme.Box(22,20,356,30),
                AccessibleName=box.Text};
            for(int i=0;i<sizes.Length;i++)preset.Items.Add(ratios[i]+"    "+sizes[i].Replace("x"," × "));
            preset.Items.Add(Language.T("自定义","Custom"));
            var width=new TextBox {Bounds=Theme.Box(22,88,141,28),AccessibleName=Language.T("宽度（像素）","Width (px)")};
            var height=new TextBox {Bounds=Theme.Box(237,88,141,28),AccessibleName=Language.T("高度（像素）","Height (px)")};
            var left=Caption(box,width.AccessibleName,57,26);left.Width=Theme.Box(0,0,141,1).Width;
            var right=Caption(box,height.AccessibleName,57,26);right.Bounds=Theme.Box(237,57,141,26);
            box.Controls.AddRange(new Control[]{preset,width,height});
            var hint=Caption(box,Language.T("画布宽高须为 128–4096 之间的偶数。","Enter even dimensions from 128 to 4096 px."),124,44);
            Action update=()=>{
                hint.ForeColor=Theme.Muted;
                int index=Array.IndexOf(sizes,width.Text+"x"+height.Text);
                preset.SelectedIndex=index<0?sizes.Length:index;
            };
            width.TextChanged+=(s,e)=>update();
            height.TextChanged+=(s,e)=>update();
            preset.SelectionChangeCommitted+=(s,e)=>{
                if(preset.SelectedIndex==sizes.Length){width.Focus();width.SelectAll();return;}
                var parts=sizes[preset.SelectedIndex].Split('x');
                width.Text=parts[0];height.Text=parts[1];
            };
            width.Text="640";height.Text="360";
            AddButton(box,"⇄",()=>{var w=width.Text;width.Text=height.Text;height.Text=w;},178,85,44,30)
                .AccessibleName=Language.T("交换宽高","Swap width and height");
            box.CancelButton=AddButton(box,Language.T("取消","Cancel"),()=>box.DialogResult=DialogResult.Cancel,180,187,80,32);
            box.AcceptButton=AddButton(box,Language.T("新建","Create"),()=>{
                foreach(var field in new[]{width,height}) {
                    int n;
                    if(!int.TryParse(field.Text,out n)||n.ToString()!=field.Text||n<128||n>4096||n%2!=0) {
                        hint.ForeColor=Color.Firebrick;field.Focus();field.SelectAll();return;
                    }
                }
                box.DialogResult=DialogResult.OK;
            },272,187,106,32,"primary");
            return box.ShowDialog(this)==DialogResult.OK ? width.Text+"x"+height.Text : null;
        }
    }

    bool Confirm(string title,string description,string accept)
    {
        using(var box=Sheet(title,470,221)) {
            var message=new TextBox { ReadOnly=true,Multiline=true,BorderStyle=BorderStyle.None,BackColor=Theme.Paper,
                Text=description,ScrollBars=ScrollBars.Vertical,Bounds=Theme.Box(22,21,426,136) };
            message.Select(0,0);
            box.Controls.Add(message);
            var no=AddButton(box,Language.T("取消", "Cancel"),()=>box.DialogResult=DialogResult.Cancel,242,169,74,31);
            var yes=AddButton(box,accept,()=>box.DialogResult=DialogResult.OK,326,169,122,31,"primary");
            box.CancelButton=no;
            box.AcceptButton=yes;
            box.ActiveControl=no;
            return box.ShowDialog(this)==DialogResult.OK;
        }
    }

    DialogResult LegacyChoice(Reply msg)
    {
        using(var box=Sheet(Language.T("检测到旧版后台","Older service detected"),500,184)) {
            Caption(box,msg.message,14,98);
            var cancel=AddButton(box,Language.T("取消","Cancel"),()=>box.DialogResult=DialogResult.Cancel,22,131,78,32);
            box.CancelButton=cancel;
            box.ActiveControl=cancel;
            if(msg.canStop) AddButton(box,Language.T("停止旧版并继续","Stop and continue"),()=>box.DialogResult=DialogResult.No,139,131,164,32);
            if(msg.canKeep) {
                box.AcceptButton=AddButton(box,Language.T("保留旧版并继续","Keep and continue"),()=>box.DialogResult=DialogResult.Yes,313,131,165,32,"primary");
            }
            return box.ShowDialog(this);
        }
    }

    void Reveal(string path)
    {
        try { Process.Start("explorer.exe","/select,"+Workspace.Quote(path)); }
        catch(Exception ex) { Status(ex.Message,true); }
    }

    void Tools()
    {
        using(var box=Sheet(Language.T("插件与外部工具", "Plugins and tools"),624,648)) {
            var view=new Panel { Dock=DockStyle.Fill,AutoScroll=true,AutoScrollMinSize=Theme.Box(0,0,0,520).Size };
            var render=new Panel { Dock=DockStyle.Top,Height=Theme.Px(116) };
            box.Controls.Add(view);
            box.Controls.Add(render);
            box.ClientSize=new Size(box.ClientSize.Width,Math.Min(box.ClientSize.Height,Screen.FromControl(this).WorkingArea.Height-Theme.Px(70)));
            view.Width=box.ClientSize.Width;
            var done=AddButton(render,Language.T("完成", "Done"),box.Close,525,14,62,28);
            box.CancelButton=done;
            var connections=Caption(view,Language.T("本机 Agent", "Local agents"),17,24,true);
            connections.Width=Theme.Px(554);
            connections.AutoEllipsis=true;
            var clientActions=new Panel {Bounds=Theme.Box(22,50,566,34)};
            view.Controls.Add(clientActions);
            Caption(view,Language.T("在编辑器选择终端或 APP 会话。账号、模型、技能和权限由原生客户端管理。","Choose a terminal or app session in the editor. Your client manages sign-in, models, skills and permissions."),88,44);
            Caption(view,Language.T("Codex 插件", "Codex plugin"),140,25,true);
            Caption(view,Language.T("在 Codex 添加 GitHub 市场或解压后的 ZIP 目录，再安装插件。插件通过 MCP 读取图层和选区，修改进入可撤销草稿。", "Add the GitHub marketplace or extracted ZIP folder in Codex, then install the plugin. MCP reads layers and selections. Edits go into an undoable draft."),168,43);
            Caption(view,Language.T("插件需要 Codex 能运行 node。也可单独使用 MCP 配置，直接调用应用内置运行环境。", "The plugin needs Node.js. Alternatively, use MCP with the bundled runtime."),254,39);
            var updateHeading=Caption(view,Language.T("应用更新", "App updates"),299,26,true);
            updateHeading.Width=Theme.Px(140);
            var versionLabel=Caption(view,"VidBricks "+DisplayVersion(),299,26);
            int end=versionLabel.Right;
            versionLabel.Left=updateHeading.Right+Theme.Px(8);
            versionLabel.Width=end-versionLabel.Left;
            versionLabel.TextAlign=ContentAlignment.MiddleRight;
            var toggle=new CheckBox { Text=automatic.AccessibleName,Checked=automatic.Checked,Bounds=Theme.Box(22,327,550,25) };
            toggle.CheckedChanged+=(s,e)=>automatic.Checked=toggle.Checked;
            view.Controls.Add(toggle);
            dialogCheck=AddButton(view,Language.T("检查更新", "Updates"),()=>CheckUpdate(false),22,359,84,28);
            dialogInstall=AddButton(view,Language.T("下载并安装", "Install update"),()=>CheckUpdate(true,true),116,359,100,28);
            updateLabel=Caption(view,updateText.Text,352,40);
            updateLabel.Left=Theme.Px(225);
            updateLabel.Width=Theme.Px(360);
            dialogDownload=new ProgressStrip(Language.T("应用更新进度", "Update progress")) { Bounds=Theme.Box(227,381,354,6) };
            view.Controls.Add(dialogDownload);
            SyncDialogUpdate();
            Caption(view,Language.T("保存并空闲后刷新编辑器，新任务使用最新业务补丁。完整升级会保留工程和设置。", "Editors reload when saved and idle. New tasks use updated logic. Full upgrades preserve projects and settings."),393,30);
            var result=new TextBox { ReadOnly=true,Multiline=true,BackColor=Theme.Paper,BorderStyle=BorderStyle.None,
                Bounds=Theme.Box(22,53,564,43),ForeColor=Theme.Muted,ScrollBars=ScrollBars.Vertical };
            result.Text=String.IsNullOrEmpty(clientStatus)
                ? Language.T("首次准备约 249 MB，下载独立浏览器和 FFmpeg 9.1。也可导入两个原始 ZIP，后续抽帧和导出均可离线进行。","First setup downloads a standalone browser and FFmpeg 9.1 (249 MB). Import both ZIPs for offline setup. Stills and video then work offline.")
                : clientStatus;
            render.Controls.Add(result);
            var agent=Path.Combine(Workspace.Root,"agent");
            Action<string> copy=text=>{ Clipboard.SetText(text); result.Text=Language.T("已复制到剪贴板。", "Copied."); };
            Action<Action> safe=action=>{ try { action(); } catch(Exception ex) { result.Text=ex.Message; } };
            var taskBar=new ProgressStrip(Language.T("工具准备进度", "Tool progress")) { Bounds=Theme.Box(22,101,564,6) };
            render.Controls.Add(taskBar);
            Workspace loading=null;
            var stop=AddButton(render,Language.T("取消", "Cancel"),()=>{
                if(loading!=null) loading.Stop();
            },425,14,88,28);
            stop.Visible=false;
            Action<string,string,string> run=async (command,action,extra)=>{
                if(managing) return;
                managing=true;
                bool renderer=command=="renderer";
                taskBar.ShowProgress(true);
                result.Text=renderer?Language.T("正在检查离线渲染工具…","Checking renderer…"):
                    command=="identity"?Language.T("正在读取版本…","Reading version…"):command=="clients"?Language.T("正在准备客户端插件…", "Preparing client plugin…"):Language.T("正在检查本机连接…", "Checking local launchers…");
                view.Enabled=false;
                foreach(Control control in render.Controls) if(control is Button) control.Enabled=control==stop;
                stop.Visible=renderer;
                if(renderer) box.CancelButton=stop;
                try {
                    using(var worker=new Workspace()) {
                        if(renderer) loading=worker;
                        var msg=await worker.Run(command,action,extra,update=>{
                            if(update.progress==null) return;
                            taskBar.ShowProgress(true,update.percent);
                            result.Text=update.progress+(update.percent.HasValue?"  "+update.percent+"%":"");
                        });
                        if(worker.Stopped) result.Text=Language.T("已取消准备，可随时重试。","Setup cancelled. You can retry at any time.");
                        else if(command=="agents") {
                            lastConnections=msg;
                            connections.Text=Language.T("本机 Agent · ", "Local agents · ")+msg.source;
                            result.Text=connections.Text;
                        }
                        else {
                            if(msg.clipboard!=null) copy(msg.clipboard);
                            if(msg.directory!=null) Reveal(msg.directory);
                            clientStatus=result.Text=msg.message;
                        }
                    }
                } catch(Exception ex) { result.Text=ex.Message; }
                finally {
                    managing=false;
                    loading=null;
                    stop.Visible=false;
                    box.CancelButton=done;
                    taskBar.ShowProgress(false);
                    view.Enabled=true;
                    foreach(Control control in render.Controls) if(control is Button) control.Enabled=true;
                    SyncDialogUpdate();
                }
            };
            AddButton(render,Language.T("准备离线渲染","Prepare offline rendering"),()=>run("renderer","",""),22,14,195,28,"primary");
            AddButton(render,Language.T("导入离线包","Import ZIPs"),()=>{
                using(var dialog=new OpenFileDialog { RestoreDirectory=true,Filter="ZIP|*.zip",CheckFileExists=true }) {
                    dialog.Title=Language.T("第 1 步 · 选择 chrome-headless-shell-win64.zip","Step 1 · Select chrome-headless-shell-win64.zip");
                    if(dialog.ShowDialog(box)!=DialogResult.OK) return;
                    var browser=dialog.FileName;
                    dialog.FileName="";
                    dialog.InitialDirectory=Path.GetDirectoryName(browser);
                    dialog.Title=Language.T("第 2 步 · 选择 ffmpeg-9.1-essentials_build.zip","Step 2 · Select ffmpeg-9.1-essentials_build.zip");
                    if(dialog.ShowDialog(box)==DialogResult.OK) run("renderer",browser,dialog.FileName);
                }
            },229,14,118,28);
            box.FormClosing+=(s,e)=>{ if(managing && e.CloseReason==CloseReason.UserClosing) e.Cancel=true; };
            Action<string> menu=action=>{
                var list=new ContextMenuStrip();
                if(action=="add") {
                    foreach(var protocol in new[]{"acp","claude","codex","pi"}) {
                        var kind=protocol;
                        list.Items.Add(kind.ToUpperInvariant(),null,(s,e)=>{
                            using(var picker=new OpenFileDialog()) {
                                picker.Title=Language.T("选择原生启动器","Choose native launcher");
                                picker.Filter="Agent|*.exe;*.com;*.cmd;*.js;*.mjs;*.cjs";
                                if(picker.ShowDialog(box)==DialogResult.OK)run("agents",kind,picker.FileName);
                            }
                        });
                    }
                } else {
                    if(action=="use")list.Items.Add(Language.T("每次选择","Ask each time"),null,(s,e)=>run("agents","use",""));
                    if(lastConnections!=null && lastConnections.agents!=null)
                        foreach(var item in lastConnections.agents) {
                            if(action=="unlink"&&!item.custom)continue;
                            var link=item;
                            var row=list.Items.Add((lastConnections.preferred==link.id?"✓ ":"")+link.name,null,(s,e)=>run("agents",action,link.id));
                            row.ToolTipText=link.location ?? link.name;
                            row.Enabled=action=="unlink"||link.available;
                        }
                }
                if(list.Items.Count==0)list.Items.Add(Language.T("暂无自定义连接","No custom launchers")).Enabled=false;
                list.Closed+=(s,e)=>list.Dispose();
                list.Show(Cursor.Position);
            };
            AddButton(clientActions,Language.T("重新检测","Rescan"),()=>run("agents","status",""),0,1,104,28);
            AddButton(clientActions,Language.T("首选连接","Preferred agent"),()=>menu("use"),112,1,140,28);
            AddButton(clientActions,Language.T("添加启动器","Add launcher"),()=>menu("add"),260,1,128,28);
            AddButton(clientActions,Language.T("移除连接","Unlink"),()=>menu("unlink"),396,1,112,28);
            box.Shown+=(s,e)=>run("agents","status","");
            AddButton(view,Language.T("复制 GitHub 市场地址", "Copy marketplace URL"),()=>run("clients","marketplace",""),22,217,166,28);
            AddButton(view,Language.T("导出 Codex 插件 ZIP", "Export Codex ZIP"),()=>run("clients","codex",""),198,217,158,28);
            AddButton(view,Language.T("复制 Codex MCP 配置", "Copy Codex MCP"),()=>run("clients","mcp",""),366,217,166,28);
            AddButton(view,Language.T("复制应用 MCP 配置", "Copy app MCP"),()=>safe(()=>copy(Workspace.Json.Serialize(new {
                mcpServers=new {studio=new {command=Workspace.Node,args=new[]{Path.Combine(agent,"bin.mjs"),"mcp","--app","--stdio"}}}
            }))),22,438,152,28);
            AddButton(view,Language.T("导出 Claude Desktop 扩展", "Export Claude extension"),()=>run("clients","claude",""),184,438,192,28);
            AddButton(view,Language.T("复制 Pi 扩展路径", "Copy Pi path"),()=>safe(()=>copy(Path.Combine(agent,@"src\studio-extension.mjs"))),386,438,146,28);
            AddButton(view,Language.T("查看 Skill", "View Skill"),()=>Reveal(Path.Combine(agent,@"skills\vidbricks\SKILL.md")),22,478,91,28);
            AddButton(view,Language.T("接入教程", "Setup guide"),()=>safe(()=>Process.Start("notepad.exe",Workspace.Quote(Path.Combine(agent,"CHATGPT.md")))),123,478,92,28);
            AddButton(view,Language.T("版本诊断", "Build info"),()=>run("identity","",""),360,478,132,28);
            AddButton(view,Language.T("复制 CLI 路径", "Copy CLI path"),()=>safe(()=>copy(Path.Combine(Workspace.Root,"studio-agent.cmd"))),225,478,125,28);
            box.ShowDialog(this);
            updateLabel=null;
            dialogCheck=dialogInstall=null;
            dialogDownload=null;
        }
    }
}
