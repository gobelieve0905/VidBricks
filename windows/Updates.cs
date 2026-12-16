using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Library
{
    sealed class Release
    {
        public string tag_name { get; set; }
        public Asset[] assets { get; set; }
    }
    sealed class Asset
    {
        public string name { get; set; }
        public string browser_download_url { get; set; }
        public string digest { get; set; }
    }

    readonly Timer updateTimer=new Timer();
    Label updateLabel;
    bool checking;

    void ScheduleUpdates()
    {
        updateTimer.Interval=3000;
        updateTimer.Tick+=(s,e)=>{
            updateTimer.Interval=6*60*60*1000;
            if(automatic.Checked) CheckUpdate(true);
        };
        updateTimer.Start();
    }

    void UpdateStatus(string text,bool available=false)
    {
        update=text;
        if(updateLabel!=null) updateLabel.Text=text;
        hint.SetToolTip(footer,text);
        install.Visible=available;
        LayoutFooter();
    }

    async void CheckUpdate(bool download,bool explicitInstall=false)
    {
        if(checking) return;
        checking=true;
        check.Enabled=false;
        UpdateStatus("正在检查更新…");
        string target=null;
        try {
            ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;
            using(var http=new HttpClient { Timeout=TimeSpan.FromMinutes(5) }) {
                http.DefaultRequestHeaders.UserAgent.ParseAdd("Remotion-Studio-Agent");
                const string api="https://api.github.com/repos/gobelieve0905/remotion-studio-agent/releases/latest";
                string data;
                using(var timeout=new System.Threading.CancellationTokenSource(12000))
                using(var response=await http.GetAsync(api,timeout.Token))
                    data=await response.EnsureSuccessStatusCode().Content.ReadAsStringAsync();
                var release=Workspace.Json.Deserialize<Release>(data);
                var currentVersion=Workspace.Json.Deserialize<Reply>(File.ReadAllText(Path.Combine(Workspace.Root,@"agent\package.json"))).version;
                if(new Version(release.tag_name.TrimStart('v'))<=new Version(currentVersion)) {
                    UpdateStatus("当前已是最新版 v"+currentVersion); return;
                }
                string available="发现新版本 "+release.tag_name;
                if(!download || (!explicitInstall && !automatic.Checked)) { UpdateStatus(available,true); return; }
                if(current!=null || sessions.Count!=0) { UpdateStatus("请先停止工程再安装更新。",true); return; }
                var asset=release.assets.FirstOrDefault(a=>a.name.EndsWith("-win-x64-Setup.exe",StringComparison.OrdinalIgnoreCase));
                if(asset==null || asset.digest==null || !asset.digest.StartsWith("sha256:"))
                    throw new InvalidDataException("缺少 Windows 安装包或 SHA-256。");
                UpdateStatus("正在下载 "+release.tag_name+"…");
                target=Path.Combine(Path.GetTempPath(),"Studio-"+Guid.NewGuid().ToString("N")+".exe");
                using(var response=await http.GetAsync(asset.browser_download_url))
                using(var output=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None,81920,true))
                    await response.EnsureSuccessStatusCode().Content.CopyToAsync(output);
                string hash=await Task.Run(()=>{
                    using(var sha=SHA256.Create())
                    using(var file=File.OpenRead(target)) return BitConverter.ToString(sha.ComputeHash(file)).Replace("-","");
                });
                if(!String.Equals(asset.digest,"sha256:"+hash,StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("安装包 SHA-256 校验失败。");
                if(current!=null || sessions.Count!=0 || (!explicitInstall && !automatic.Checked)) {
                    UpdateStatus(available,true); return;
                }
                Process.Start(target,"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART");
                target=null;
                quitting=true;
                Close();
            }
        } catch(Exception ex) { UpdateStatus("检查更新失败："+ex.Message); }
        finally {
            checking=false;
            if(!IsDisposed) check.Enabled=true;
            if(target!=null) try { File.Delete(target); } catch(IOException) {}
        }
    }
}
