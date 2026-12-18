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
        public string html_url { get; set; }
        public Asset[] assets { get; set; }
    }
    sealed class Asset
    {
        public string name { get; set; }
        public string browser_download_url { get; set; }
        public string digest { get; set; }
        public long size { get; set; }
    }

    readonly Timer updateTimer=new Timer();
    readonly System.Threading.CancellationTokenSource updateCancellation=new System.Threading.CancellationTokenSource();
    Label updateLabel;
    ProgressStrip dialogDownload;
    ActionButton dialogCheck,dialogInstall;
    bool checking;
    string pendingHotfix;

    void ScheduleUpdates()
    {
        updateTimer.Interval=3000;
        updateTimer.Tick+=(s,e)=>{
            updateTimer.Interval=6*60*60*1000;
            if(automatic.Checked) CheckUpdate(true);
        };
        updateTimer.Start();
    }

    void UpdateStatus(string text,bool available=false,int? percent=null)
    {
        if(IsDisposed) return;
        bool hasUpdate=!String.IsNullOrEmpty(text);
        updateText.Visible=hasUpdate;
        int height=Theme.Px(hasUpdate?88:56);
        if(footer.Height!=height) {
            footer.SetBounds(0,ClientSize.Height-height,ClientSize.Width,height);
            list.Height=footer.Top-list.Top;
        }
        updateText.Text=text;
        hint.SetToolTip(updateText,text);
        downloadBar.ShowProgress(checking,percent);
        install.Visible=available;
        check.Enabled=!checking;
        SyncDialogUpdate();
        LayoutFooter();
    }

    void SyncDialogUpdate()
    {
        if(updateLabel==null) return;
        updateLabel.Height=Theme.Px(checking?27:40);
        updateLabel.Text=updateText.Text;
        dialogDownload.ShowProgress(checking,downloadBar.Percent);
        dialogCheck.Enabled=dialogInstall.Enabled=!checking && !managing;
    }

    internal static async Task<string> LatestRelease(HttpClient http,System.Threading.CancellationToken token,Action retry)
    {
        const string api="https://api.github.com/repositories/1498777289/releases/latest";
        for(int attempt=0;;attempt++) {
            using(var timeout=System.Threading.CancellationTokenSource.CreateLinkedTokenSource(token)) {
                timeout.CancelAfter(TimeSpan.FromSeconds(60));
                try {
                    using(var response=await http.GetAsync(api,timeout.Token)) {
                        if(!response.IsSuccessStatusCode)
                            throw new InvalidDataException("GitHub HTTP "+(int)response.StatusCode);
                        return await response.Content.ReadAsStringAsync();
                    }
                } catch(OperationCanceledException) {
                    if(token.IsCancellationRequested || attempt!=0) throw;
                } catch(HttpRequestException ex) {
                    var cause=ex.InnerException as WebException;
                    if(attempt!=0 || (cause!=null && (cause.Status==WebExceptionStatus.TrustFailure ||
                        cause.Status==WebExceptionStatus.SecureChannelFailure))) throw;
                }
            }
            token.ThrowIfCancellationRequested();
            retry();
            await Task.Delay(1000,token);
        }
    }

    internal static async Task CopyDownload(Stream input,Stream output,long size,Action<int> report,System.Threading.CancellationToken token)
    {
        var buffer=new byte[81920];
        long received=0;
        int count,last=-1;
        while((count=await input.ReadAsync(buffer,0,buffer.Length,token).ConfigureAwait(false))>0) {
            await output.WriteAsync(buffer,0,count,token).ConfigureAwait(false);
            received+=count;
            if(size<=0) continue;
            if(received>size) throw new InvalidDataException(Language.T("安装包大小不符。", "Incorrect package size."));
            int percent=(int)(100.0*received/size);
            if(percent!=last) { report(percent); last=percent; }
        }
        if(received==0 || (size>0 && received!=size)) throw new InvalidDataException(Language.T("安装包下载不完整。", "Incomplete download."));
    }

    async Task ActivateHotfix(string digest)
    {
        using(var worker=new Workspace()) {
            var patch=await worker.Run("hotfix","activate",digest);
            if(!IsDisposed && !updateCancellation.IsCancellationRequested)
                UpdateStatus(Language.T("已安装补丁 · ","Hotfix installed · ")+patch.version);
        }
    }

    async void CheckUpdate(bool download,bool explicitInstall=false)
    {
        if(checking || managing) return;
        string selected=explicitInstall?pendingHotfix:null;
        pendingHotfix=null;
        checking=true;
        UpdateStatus(Language.T("正在检查更新…", "Checking for updates…"));
        string target=null,stage=Language.T("检查更新", "Updates");
        try {
            if(selected!=null) {
                stage=Language.T("安装应用补丁","Installing hotfix");
                UpdateStatus(stage+"…");
                await ActivateHotfix(selected);
                return;
            }
            ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;
            using(var http=new HttpClient())
            using(var timeout=System.Threading.CancellationTokenSource.CreateLinkedTokenSource(updateCancellation.Token)) {
                http.DefaultRequestHeaders.UserAgent.ParseAdd("VidBricks");
                string data=await LatestRelease(http,updateCancellation.Token,
                    ()=>UpdateStatus(Language.T("正在重连 GitHub…","Reconnecting to GitHub…")));
                var release=Workspace.Json.Deserialize<Release>(data);
                var currentVersion=Workspace.Json.Deserialize<Reply>(File.ReadAllText(Path.Combine(Workspace.Root,@"agent\package.json"))).version;
                if(!System.Text.RegularExpressions.Regex.IsMatch(release.tag_name,@"\Av[0-9]+\.[0-9]+\.[0-9]+\z"))
                    throw new InvalidDataException(Language.T("发布版本号无效。","Invalid release version."));
                string version=release.tag_name.Substring(1);
                if(new Version(version)<=new Version(currentVersion)) {
                    stage=Language.T("检查应用补丁","Checking hotfixes");
                    UpdateStatus(stage+"…");
                    Reply patch;
                    using(var worker=new Workspace()) patch=await worker.Run("hotfix","check");
                    if(IsDisposed || updateCancellation.IsCancellationRequested) return;
                    if(String.IsNullOrEmpty(patch.digest)) {
                        UpdateStatus(patch.message??(Language.T("当前已是最新版 v","Up to date · v")+patch.version)); return;
                    }
                    if(!download || explicitInstall || !automatic.Checked) {
                        pendingHotfix=patch.digest;
                        UpdateStatus(patch.message??(Language.T("发现编辑器补丁 ","Editor hotfix available · ")+patch.version),true); return;
                    }
                    stage=Language.T("安装应用补丁","Installing hotfix");
                    UpdateStatus(stage+"…");
                    await ActivateHotfix(patch.digest);
                    return;
                }
                // A full upgrade may be deferred while projects are open.
                // Failure to refresh withdrawals must not block the upgrade.
                try {
                    using(var worker=new Workspace()) await worker.Run("hotfix","revocations");
                } catch(Exception) { /* Recorded by hotfix diagnose. */ }
                if(IsDisposed || updateCancellation.IsCancellationRequested) return;
                string available=Language.T("发现新版本 ", "Update available · ")+release.tag_name;
                if(!download || (!explicitInstall && !automatic.Checked)) { UpdateStatus(available,true); return; }
                if(current!=null || sessions.Count!=0 || managing) { UpdateStatus(Language.T("请先完成当前任务并停止工程。", "Finish current tasks and stop all projects first."),true); return; }
                var name="VidBricks-"+version+"-win-x64-Setup.exe";
                var asset=release.assets.FirstOrDefault(a=>a.name==name);
                // Match the canonical repository returned for the fixed GitHub repository ID.
                var project=System.Text.RegularExpressions.Regex.Match(release.html_url??"",
                    @"\A(https://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9_.-]+)/releases/tag/"+System.Text.RegularExpressions.Regex.Escape(release.tag_name)+@"\z");
                if(asset==null || !project.Success || asset.browser_download_url!=project.Groups[1].Value+"/releases/download/"+release.tag_name+"/"+name ||
                    asset.digest==null || !System.Text.RegularExpressions.Regex.IsMatch(asset.digest,@"\Asha256:[0-9a-fA-F]{64}\z"))
                    throw new InvalidDataException(Language.T("缺少 Windows 安装包或 SHA-256。", "Missing Windows installer or SHA-256 checksum."));
                stage=Language.T("下载更新", "Download update");
                string label=Language.T("正在下载 ", "Downloading ")+release.tag_name;
                UpdateStatus(label+"…");
                timeout.CancelAfter(TimeSpan.FromMinutes(5));
                target=Path.Combine(Path.GetTempPath(),"VidBricks-"+Guid.NewGuid().ToString("N")+".exe");
                using(var response=await http.GetAsync(asset.browser_download_url,HttpCompletionOption.ResponseHeadersRead,timeout.Token))
                using(var input=await response.EnsureSuccessStatusCode().Content.ReadAsStreamAsync())
                using(timeout.Token.Register(input.Dispose))
                using(var output=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None,81920,true)) {
                    long total=response.Content.Headers.ContentLength??asset.size;
                    IProgress<int> progress=new Progress<int>(value=>{
                        if(stage==Language.T("下载更新", "Download update") && checking && !IsDisposed) UpdateStatus(label+"  "+value+"%",false,value);
                    });
                    await CopyDownload(input,output,total,progress.Report,timeout.Token);
                }
                stage=Language.T("校验更新", "Verify update");
                UpdateStatus(Language.T("正在校验安装包…", "Verifying package…"));
                string hash=await Task.Run(()=>{
                    using(var sha=SHA256.Create())
                    using(var file=File.OpenRead(target)) return BitConverter.ToString(sha.ComputeHash(file)).Replace("-","");
                });
                if(!String.Equals(asset.digest,"sha256:"+hash,StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException(Language.T("安装包 SHA-256 校验失败。", "Package checksum mismatch."));
                if(IsDisposed || updateCancellation.IsCancellationRequested) return;
                if(current!=null || sessions.Count!=0 || managing || (!explicitInstall && !automatic.Checked)) {
                    UpdateStatus(available,true); return;
                }
                stage=Language.T("安装更新", "Install update");
                UpdateStatus(Language.T("正在启动安装程序…", "Starting installer…"));
                var info=FileVersionInfo.GetVersionInfo(target);
                if((info.ProductName??"").Trim()!="VidBricks" || (info.ProductVersion??"").Trim()!=version)
                    throw new InvalidDataException(Language.T("安装包与发布版本不符。","Installer does not match the release."));
                Process.Start(target,"/SILENT /SUPPRESSMSGBOXES /NORESTART /VIDBRICKSUPDATE=1");
                target=null;
                quitting=true;
                Close();
            }
        } catch(OperationCanceledException) {
            if(!updateCancellation.IsCancellationRequested)
                UpdateStatus(stage+Language.T("超时，请检查网络或系统代理后重试。", " timed out. Check your network or proxy and retry."));
        } catch(HttpRequestException) {
            UpdateStatus(stage+Language.T("失败，请检查网络或系统代理后重试。", " failed. Check your network or proxy and retry."));
        }
        catch(Exception ex) { UpdateStatus(stage+Language.T("失败：", " failed: ")+ex.Message); }
        finally {
            checking=false;
            if(!IsDisposed) {
                downloadBar.ShowProgress(false);
                check.Enabled=true;
                SyncDialogUpdate();
                LayoutFooter();
            }
            if(target!=null) try { File.Delete(target); } catch(IOException) {} catch(UnauthorizedAccessException) {}
        }
    }
}
