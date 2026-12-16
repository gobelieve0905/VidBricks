using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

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

    static readonly string FileName=Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.ApplicationData),"Remotion Studio Agent","settings.json");

    internal static Preferences Load()
    {
        Preferences value=null;
        try { if(File.Exists(FileName)) value=Workspace.Json.Deserialize<Preferences>(File.ReadAllText(FileName)); }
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

internal sealed class Reply
{
    public string error { get; set; }
    public string progress { get; set; }
    public int? percent { get; set; }
    public string ready { get; set; }
    public string source { get; set; }
    public string version { get; set; }
    public string message { get; set; }
    public string clipboard { get; set; }
    public string directory { get; set; }
    public bool installed { get; set; }
    public bool disabled { get; set; }
    public bool pick { get; set; }
    public bool install { get; set; }
    public bool editable { get; set; }
}

internal sealed class Workspace : IDisposable
{
    internal static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Node=Path.Combine(Root,@"runtime\node.exe");
    internal static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    readonly Process process=new Process();
    internal string Url;
    internal bool Stopped { get; private set; }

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
        info.UseShellExecute=false;
        info.EnvironmentVariables["VIDBRICKS_LANGUAGE"]=Language.English?"en":"zh";
        info.CreateNoWindow=true;
        info.RedirectStandardInput=info.RedirectStandardOutput=true;
        info.StandardOutputEncoding=Encoding.UTF8;
        if(command=="new" || command=="install") info.EnvironmentVariables["UV_THREADPOOL_SIZE"]="12";
        process.Start();
        Reply last=null;
        string line;
        while((line=await process.StandardOutput.ReadLineAsync())!=null) {
            if(Stopped) continue;
            last=Json.Deserialize<Reply>(line);
            if(last==null) throw new InvalidDataException(Language.T("无法读取工程状态。", "Cannot read project status."));
            if(last.error!=null) throw new InvalidOperationException(last.error);
            if(receive!=null) receive(last);
        }
        if(!Stopped && last==null) throw new InvalidOperationException(Language.T("操作未完成，请确认工程和应用文件完整。", "Check the project and app files and try again."));
        return last;
    }

    internal void Stop()
    {
        if(Stopped) return;
        Stopped=true;
        try { process.StandardInput.Close(); }
        catch (InvalidOperationException) {}
        catch (IOException) {}
    }
    public void Dispose() { Stop(); process.Dispose(); }
}
