using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;

// Runs only on a Windows desktop runner with the packaged WebView2 files.
// The owner window keeps a message loop alive while the real workspace and
// file-bearer bridge drive the embedded editor page.
internal static class WebView2Smoke
{
    static bool done;
    static bool checking;
    static Workspace worker;
    static WebView2Host host;
    static Form owner;
    static Timer timer;
    static Timer watchdog;
    static Stopwatch watchdogClock;
    static Task workspaceTask;

    static void Finish(bool success,string message)
    {
        if(done)return;
        done=true;
        if(timer!=null)timer.Stop();
        if(watchdog!=null)watchdog.Stop();
        if(!success)Console.Error.WriteLine(message);
        try { if(worker!=null)worker.Stop(); } catch(Exception error) { if(success) { success=false; Console.Error.WriteLine(error.Message); } }
        try { if(host!=null)host.Dispose(); } catch(Exception error) { if(success) { success=false; Console.Error.WriteLine(error.Message); } }
        try { if(owner!=null&&!owner.IsDisposed)owner.BeginInvoke(new Action(owner.Close)); } catch(InvalidOperationException) {}
        if(!success)Environment.ExitCode=1;
    }

    static void Message(Reply msg)
    {
        if(done)return;
        try {
            if(msg.fileResponse!=null) {
                if(host!=null)host.Receive(msg.fileResponse);
                return;
            }
            if(msg.fileTransport!=null) {
                if((msg.fileTransport.transport!="file-bearer" && msg.fileTransport.transport!="desktop") || String.IsNullOrEmpty(msg.fileTransport.token) ||
                   !Workspace.FileBrowserUrl(msg.fileTransport.browserUrl))
                    throw new InvalidDataException("Invalid file transport response");
                worker.Url=msg.fileTransport.browserUrl;
                worker.FileTransportToken=msg.fileTransport.token;
                host=WebView2Host.Open(owner,worker,worker.Url);
            }
        } catch(Exception error) { Finish(false,error.Message); }
    }

    static async void Poll(object sender,EventArgs args)
    {
        if(done||host==null||checking)return;
        if(!String.IsNullOrEmpty(host.LastError)) {
            Finish(false,"WebView2 runtime initialization failed: "+host.LastError);
            return;
        }
        if(!host.Initialized)return;
        checking=true;
        try {
            var ready=await host.Evaluate("document.querySelector('#vidbricks-file-connect') && document.querySelector('#vidbricks-file-connect').hidden && document.querySelector('#workspace').childElementCount > 0");
            if(String.Equals(ready,"true",StringComparison.OrdinalIgnoreCase))
                Finish(true,"Windows WebView2 editor opened and completed a file-channel request");
        } catch(Exception error) { Finish(false,error.Message); }
        finally { checking=false; }
    }

    static async void Watchdog(object sender,EventArgs args)
    {
        if(done)return;
        if(watchdogClock==null || watchdogClock.Elapsed < TimeSpan.FromSeconds(90))return;
        watchdog.Stop();
        var detail="Windows WebView2 smoke timed out after 90 seconds";
        if(host!=null) {
            detail+=" (initialized="+host.Initialized+", closed="+host.IsClosed+", error="+(host.LastError??"")+")";
            if(host.Initialized) {
                try {
                    var state=await host.Evaluate("JSON.stringify((()=>{const c=document.querySelector('#vidbricks-file-connect');const w=document.querySelector('#workspace');const e=document.querySelector('#vidbricks-file-error');return {readyState:document.readyState,webview:!!(window.chrome&&window.chrome.webview),connect:!!c,hidden:c?c.hidden:null,workspace:w?w.childElementCount:null,error:e?e.textContent:null,title:document.title};})())");
                    detail+=" state="+state;
                } catch(Exception error) { detail+=" evaluate="+error.Message; }
            }
        } else detail+=" (editor host was not opened)";
        Finish(false,detail);
    }

    [STAThread]
    static void Main(string[] args)
    {
        if(args.Length!=1)throw new ArgumentException("Expected a disposable project directory");
        var simulated=WebView2Host.RuntimeErrorMessage(new System.Runtime.InteropServices.COMException(
            "Class not registered",unchecked((int)0x80040154)));
        if(simulated.IndexOf("Evergreen",StringComparison.OrdinalIgnoreCase)<0)
            throw new Exception("Missing WebView2 Runtime error did not explain how to install Evergreen Runtime");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        Environment.SetEnvironmentVariable("VIDBRICKS_SUPPRESS_WEBVIEW2_ERROR","1");
        owner=new Form { ShowInTaskbar=false, StartPosition=FormStartPosition.Manual, Location=new System.Drawing.Point(-32000,-32000), Width=1, Height=1, Opacity=0 };
        worker=new Workspace();
        owner.CreateControl();
        workspaceTask=worker.Run("open",Path.GetFullPath(args[0]),"",msg=>{
            try { if(!owner.IsDisposed)owner.BeginInvoke(new Action<Reply>(Message),msg); }
            catch(InvalidOperationException) {}
        });
        workspaceTask.ContinueWith(task=>{
            if(task.IsFaulted&&!done) {
                var error=task.Exception.InnerException??task.Exception;
                try { if(!owner.IsDisposed)owner.BeginInvoke(new Action<string>(message=>Finish(false,message)),error.Message); }
                catch(InvalidOperationException) {}
            }
        });
        timer=new Timer { Interval=100 };
        timer.Tick+=Poll;
        timer.Start();
        watchdog=new Timer { Interval=1000 };
        watchdogClock=new Stopwatch();
        watchdogClock.Start();
        watchdog.Tick+=Watchdog;
        watchdog.Start();
        owner.FormClosed+=(s,e)=>{ if(!done)Finish(false,"Owner window closed before WebView2 became ready"); };
        Application.Run(owner);
        if(!done)Finish(false,"WebView2 smoke test ended without a result");
        if(workspaceTask!=null&&!workspaceTask.IsCompleted)worker.Stop();
        Console.WriteLine("Windows WebView2: "+(Environment.ExitCode==0?"editor and missing-runtime error checks OK":"failed"));
    }
}
