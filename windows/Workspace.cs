using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Runtime.InteropServices;

internal static class Language
{
    internal static bool English;
    internal static string T(string chinese,string english) { return English ? english : chinese; }
}

internal sealed class Preferences
{
    internal bool firstRun;
    public string language { get; set; }
    public bool autoUpdate { get; set; }
    public List<string> recent { get; set; }
    public Dictionary<string,string> entries { get; set; }

    static readonly string AppData=Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    static readonly string FileName=Path.Combine(AppData,"VidBricks","settings.json");

    internal static Preferences Load()
    {
        Preferences value=null;
        var file=File.Exists(FileName)?FileName:Path.Combine(AppData,"Re" + "motion Studio Agent","settings.json");
        try { if(File.Exists(file)) value=Workspace.Json.Deserialize<Preferences>(File.ReadAllText(file)); }
        catch (Exception) { /* A damaged settings file must not prevent startup. */ }
        value=value??new Preferences { firstRun=true };
        value.recent=value.recent??new List<string>();
        value.recent.RemoveAll(String.IsNullOrWhiteSpace);
        value.entries=new Dictionary<string,string>(value.entries??new Dictionary<string,string>(),StringComparer.OrdinalIgnoreCase);
        return value;
    }

    internal void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(FileName));
        File.WriteAllText(FileName,Workspace.Json.Serialize(this),new UTF8Encoding(false));
    }
}

internal sealed class AgentLink
{
    public string id { get; set; }
    public string name { get; set; }
    public bool available { get; set; }
    public bool custom { get; set; }
    public string location { get; set; }
}
internal sealed class FileTransportReply
{
    public string transport { get; set; }
    public string directory { get; set; }
    public string token { get; set; }
    public string browserUrl { get; set; }
}
internal sealed class FileTransportResponse
{
    public string id { get; set; }
    public string error { get; set; }
    public int status { get; set; }
    public Dictionary<string,string> headers { get; set; }
    public string body { get; set; }
}
internal sealed class Reply
{
    public string error { get; set; }
    public string progress { get; set; }
    public int? percent { get; set; }
    public string ready { get; set; }
    public string digest { get; set; }
    public string source { get; set; }
    public string version { get; set; }
    public string message { get; set; }
    public string clipboard { get; set; }
    public string directory { get; set; }
    public AgentLink[] agents { get; set; }
    public string preferred { get; set; }
    public bool legacyChoice { get; set; }
    public bool canKeep { get; set; }
    public bool canStop { get; set; }
    public bool migrate { get; set; }
    public int layers { get; set; }
    public FileTransportReply fileTransport { get; set; }
    public FileTransportResponse fileResponse { get; set; }
}

internal sealed class Workspace : IDisposable
{
    internal static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Node=Path.Combine(Root,@"runtime\node.exe");
    internal static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    readonly Process process=new Process();
    readonly object inputLock=new object();
    IntPtr job=IntPtr.Zero;
    internal string Url;
    internal string FileTransportToken { get; set; }
    internal WebView2Host WebView { get; set; }
    internal bool Stopped { get; private set; }

    const int JobObjectExtendedLimitInformation=9;
    const uint JobObjectLimitKillOnJobClose=0x2000;
    [StructLayout(LayoutKind.Sequential)] struct IoCounters
    {
        public ulong ReadOperationCount,WriteOperationCount,OtherOperationCount;
        public ulong ReadTransferCount,WriteTransferCount,OtherTransferCount;
    }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimitInformation
    {
        public long PerProcessUserTimeLimit,PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize,MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public IntPtr Affinity;
        public uint PriorityClass,SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimitInformation
    {
        public BasicLimitInformation BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit,JobMemoryLimit,PeakProcessMemoryUsed,PeakJobMemoryUsed;
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,IntPtr info,uint length);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);

    static IntPtr CreateProcessJob(Process process)
    {
        IntPtr handle=IntPtr.Zero,buffer=IntPtr.Zero;
        try {
            handle=CreateJobObject(IntPtr.Zero,null);
            if(handle==IntPtr.Zero)return IntPtr.Zero;
            var limits=new ExtendedLimitInformation();
            limits.BasicLimitInformation.LimitFlags=JobObjectLimitKillOnJobClose;
            var size=Marshal.SizeOf(typeof(ExtendedLimitInformation));
            buffer=Marshal.AllocHGlobal(size);
            Marshal.StructureToPtr(limits,buffer,false);
            if(!SetInformationJobObject(handle,JobObjectExtendedLimitInformation,buffer,(uint)size) ||
               !AssignProcessToJobObject(handle,process.Handle)) {
                CloseHandle(handle);return IntPtr.Zero;
            }
            return handle;
        } catch { if(handle!=IntPtr.Zero)CloseHandle(handle);return IntPtr.Zero; }
        finally { if(buffer!=IntPtr.Zero)Marshal.FreeHGlobal(buffer); }
    }

    // Only the endpoint produced by this installation's workspace may be
    // passed to the shell. Keep the session token in the URL fragment.
    internal static bool StudioUrl(string url)
    {
        if(String.IsNullOrEmpty(url)) return false;
        var match=Regex.Match(url,@"\Ahttp://127\.0\.0\.1:([1-9][0-9]{0,4})/\?composition=[A-Za-z0-9_-]+#vidbricks=[a-f0-9]{64}\z");
        int port;
        return match.Success && Int32.TryParse(match.Groups[1].Value,out port) && port>=1024 && port<=65535;
    }

    internal static bool FileBrowserUrl(string url)
    {
        Uri value;
        if(String.IsNullOrEmpty(url) || !Uri.TryCreate(url,UriKind.Absolute,out value) || value.Scheme!="file") return false;
        var path=value.LocalPath.Replace('\\','/').TrimEnd('/');
        return path.EndsWith("/browser/index.html",StringComparison.OrdinalIgnoreCase);
    }

    internal static string DisplayStatus(string text)
    {
        return Regex.Replace(text??"",@"#vidbricks=[A-Fa-f0-9]{64}","#vidbricks=…");
    }

    // Windows paths cannot contain double quotes. Escape final backslashes (drive roots).
    internal static string Quote(string path)
    {
        if(path.Contains("\"")) throw new ArgumentException(Language.T("路径无效。","Invalid path."));
        return "\""+path+new string('\\',path.Length-path.TrimEnd('\\').Length)+"\"";
    }

    internal async Task<Reply> Run(string command,string input,string entry="",Action<Reply> receive=null)
    {
        var info=process.StartInfo;
        info.FileName=Node;
        info.WorkingDirectory=Root;
        info.Arguments="workspace.mjs "+command+" "+Quote(input)+" "+Quote(entry);
        if(command=="renderer") info.Arguments+=" --monitor";
        info.UseShellExecute=false;
        info.EnvironmentVariables["VIDBRICKS_LANGUAGE"]=Language.English?"en":"zh";
        info.CreateNoWindow=true;
        info.RedirectStandardInput=info.RedirectStandardOutput=true;
        info.StandardOutputEncoding=Encoding.UTF8;
        if(command=="new" || command=="migrate") info.EnvironmentVariables["UV_THREADPOOL_SIZE"]="12";
        process.Start();
        job=CreateProcessJob(process);
        Reply last=null;
        string line;
        while((line=await process.StandardOutput.ReadLineAsync())!=null) {
            if(Stopped) continue;
            last=Json.Deserialize<Reply>(line);
            if(last==null) throw new InvalidDataException(Language.T("无法读取工程状态。", "Cannot read project status."));
            if(last.error!=null) throw new InvalidOperationException(last.error);
            if(receive!=null) receive(last);
        }
        if(!Stopped) await Task.Run(()=>process.WaitForExit());
        if(!Stopped && (last==null || process.ExitCode!=0)) throw new InvalidOperationException(Language.T("操作未完成，请确认工程和应用文件完整。", "Check the project and app files and try again."));
        return last;
    }

    internal void ChooseLegacy(bool keep)
    {
        process.StandardInput.WriteLine(keep?"keep":"stop");
        process.StandardInput.Flush();
    }

    internal void SendFileRequest(string json)
    {
        if(Stopped) throw new InvalidOperationException(Language.T("工程已停止。","The project has stopped."));
        if(String.IsNullOrEmpty(json)) throw new ArgumentException(Language.T("文件编辑器请求无效。","Invalid file editor request."));
        lock(inputLock) {
            process.StandardInput.WriteLine(json);
            process.StandardInput.Flush();
        }
    }

    internal void Stop()
    {
        if(Stopped) return;
        Stopped=true;
        if(WebView!=null) { WebView.Dispose(); WebView=null; }
        try { process.StandardInput.Close(); }
        catch (InvalidOperationException) {}
        catch (IOException) {}
        try {
            if(!process.HasExited) {
                if(job!=IntPtr.Zero) {
                    TerminateJobObject(job,1);
                    process.WaitForExit(5000);
                } else if(!process.WaitForExit(5000)) {
                    process.Kill();
                    process.WaitForExit(5000);
                }
            }
        }
        catch (InvalidOperationException) {}
        catch (System.ComponentModel.Win32Exception) {}
        finally {
            if(job!=IntPtr.Zero) { CloseHandle(job);job=IntPtr.Zero; }
        }
    }
    public void Dispose() { Stop(); process.Dispose(); }
}
