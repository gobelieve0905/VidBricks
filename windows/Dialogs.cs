using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

internal sealed partial class Library
{
    Reply lastPi;
    bool managing;
    string clientStatus="";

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
            var pi=Caption(view,Language.T("Pi Agent · 可选，尚未检测", "Pi Agent · Optional, not checked"),17,24,true);
            pi.Width=Theme.Px(480);
            var piActions=new Panel {Bounds=Theme.Box(22,50,566,34)};
            view.Controls.Add(piActions);
            Caption(view,Language.T("在 Pi 终端中用 /login 登录，/model 选择模型，/logout 退出。发送前在编辑器面板点「检测 Pi」。无需 AI 也可以编辑和导出。", "Use /login, /model and /logout in the Pi terminal. Select Check Pi before sending. Editing and export work without AI."),88,44);
            Caption(view,Language.T("Codex 插件", "Codex plugin"),140,25,true);
            Caption(view,Language.T("在 Codex 添加 GitHub 市场或解压后的 ZIP 目录，再安装插件。插件通过 MCP 读取图层和选区，修改进入可撤销草稿。", "Add the GitHub marketplace or extracted ZIP folder in Codex, then install the plugin. MCP reads layers and selections. Edits go into an undoable draft."),168,43);
            Caption(view,Language.T("插件需要 Codex 能运行 node。也可单独使用 MCP 配置，直接调用应用内置运行环境。", "The plugin needs Node.js. Alternatively, use MCP with the bundled runtime."),254,39);
            Caption(view,Language.T("应用更新", "App updates"),299,26,true);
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
            Action terminal=()=>safe(()=>Process.Start(new ProcessStartInfo(Path.Combine(Workspace.Root,"studio-agent.cmd"),"setup") {
                WorkingDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),UseShellExecute=true
            }));
            Action<Reply> showPi=null;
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
                    command=="identity"?Language.T("正在读取版本…","Reading version…"):command=="clients"?Language.T("正在准备客户端插件…", "Preparing client plugin…"):Language.T("正在处理 Pi 插件…", "Working on Pi plugin…");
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
                        else if(command=="plugin") { lastPi=msg; showPi(msg); result.Text=pi.Text; }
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
            showPi=msg=>{
                while(piActions.Controls.Count>0) piActions.Controls[0].Dispose();
                if(msg!=null) pi.Text="Pi Agent · "+msg.source+" "+msg.version;
                int x=0;
                Action<string,string> add=(label,action)=>{
                    AddButton(piActions,label,()=>run("plugin",action,""),x,1,96,28);
                    x+=104;
                };
                if(msg!=null && msg.installed) {
                    if(msg.disabled) add(Language.T("启用插件", "Enable"),"enable"); else add(Language.T("禁用插件", "Disable"),"disable");
                    add(Language.T("更新插件", "Update"),"update");
                    add(Language.T("卸载插件", "Uninstall"),"uninstall");
                } else if(msg!=null && msg.version==null) add(Language.T("安装 Pi 插件", "Install Pi plugin"),"install");
                if(msg!=null && msg.version!=null) { AddButton(piActions,Language.T("打开 Pi 终端", "Pi terminal"),terminal,x,1,106,28); x+=114; }
                add(Language.T("检测 Pi", "Check Pi"),"status");
            };
            showPi(lastPi);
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
