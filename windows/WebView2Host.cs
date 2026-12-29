using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Linq.Expressions;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// The desktop build intentionally has no compile-time WebView2 reference. The
// SDK DLLs are shipped beside the executable and loaded here, so the compiler
// remains usable on a clean build host while the editor stays inside VidBricks
// at runtime. This also keeps the browser channel independent of Chrome and
// Edge process registration.
internal sealed class WebView2Host : IDisposable
{
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    readonly Form window;
    readonly Workspace worker;
    readonly string browserUrl;
    readonly string userDataFolder;
    readonly Control view;
    object core;
    Delegate initializationHandler;
    Delegate messageHandler;
    System.Windows.Forms.Timer initializationTimer;
    bool closed;
    internal bool Initialized { get; private set; }
    internal string LastError { get; private set; }

    internal bool IsClosed { get { return closed || window.IsDisposed; } }

    static bool ProcessAlive(int pid)
    {
        if(pid<=0)return false;
        try { using(var process=Process.GetProcessById(pid))return !process.HasExited; }
        catch(ArgumentException) { return false; }
        catch(InvalidOperationException) { return false; }
    }

    static void CleanupStaleUserDataFolders(string root)
    {
        if(!Directory.Exists(root))return;
        foreach(var folder in Directory.GetDirectories(root)) {
            var marker=Path.Combine(folder,".session.pid");
            var live=false;
            try { if(File.Exists(marker))live=ProcessAlive(Int32.Parse(File.ReadAllText(marker))); }
            catch(FormatException) {}
            catch(IOException) { live=true; }
            if(!live)RemoveUserDataFolder(folder);
        }
    }

    static string NewUserDataFolder()
    {
        var root=Path.Combine(Path.GetTempPath(),"VidBricks","WebView2");
        Directory.CreateDirectory(root);
        CleanupStaleUserDataFolders(root);
        var folder=Path.Combine(root,Guid.NewGuid().ToString("N"));
        try {
            Directory.CreateDirectory(folder);
            File.WriteAllText(Path.Combine(folder,".session.pid"),Process.GetCurrentProcess().Id.ToString());
            return folder;
        } catch {
            RemoveUserDataFolder(folder);
            throw;
        }
    }

    static void RemoveUserDataFolder(string folder)
    {
        if(String.IsNullOrEmpty(folder))return;
        for(var attempt=0;attempt<5;attempt++) {
            try { Directory.Delete(folder,true); return; }
            catch(IOException) { System.Threading.Thread.Sleep(50); }
            catch(UnauthorizedAccessException) { System.Threading.Thread.Sleep(50); }
        }
    }

    static Assembly LoadAssembly()
    {
        var loaded=AppDomain.CurrentDomain.GetAssemblies().FirstOrDefault(a=>
            String.Equals(a.GetName().Name,"Microsoft.Web.WebView2.WinForms",StringComparison.OrdinalIgnoreCase));
        if(loaded!=null) return loaded;
        var root=AppDomain.CurrentDomain.BaseDirectory;
        var names=new[]{
            Path.Combine(root,"Microsoft.Web.WebView2.WinForms.dll"),
            Path.Combine(root,"WebView2","Microsoft.Web.WebView2.WinForms.dll")
        };
        foreach(var file in names) {
            if(!File.Exists(file)) continue;
            try { return Assembly.LoadFrom(file); }
            catch(BadImageFormatException) {}
            catch(FileLoadException) {}
        }
        return null;
    }

    static Delegate EventHandler(object target,EventInfo eventInfo,string methodName)
    {
        var invoke=eventInfo.EventHandlerType.GetMethod("Invoke");
        var parameters=invoke.GetParameters().Select(p=>Expression.Parameter(p.ParameterType,p.Name)).ToArray();
        var method=typeof(WebView2Host).GetMethod(methodName,BindingFlags.Instance|BindingFlags.NonPublic);
        var arguments=parameters.Select(p=>Expression.Convert(p,typeof(object))).ToArray();
        var call=Expression.Call(Expression.Constant(target),method,arguments);
        return Expression.Lambda(eventInfo.EventHandlerType,call,parameters).Compile();
    }

    static object Property(object target,string name)
    {
        if(target==null) return null;
        var property=target.GetType().GetProperty(name,BindingFlags.Instance|BindingFlags.Public);
        return property==null?null:property.GetValue(target,null);
    }

    static object Call(object target,string name,params object[] arguments)
    {
        var method=target.GetType().GetMethods(BindingFlags.Instance|BindingFlags.Public)
            .Where(candidate=>candidate.Name==name&&candidate.GetParameters().Length==arguments.Length)
            .FirstOrDefault(candidate=>candidate.GetParameters().Select((parameter,index)=>
                arguments[index]==null || parameter.ParameterType.IsInstanceOfType(arguments[index]) ||
                parameter.ParameterType==arguments[index].GetType()).All(value=>value));
        if(method==null) throw new MissingMethodException(target.GetType().FullName,name);
        return method.Invoke(target,arguments);
    }

    WebView2Host(Form owner,Workspace worker,string url,Assembly assembly,string dataFolder)
    {
        this.worker=worker;
        browserUrl=url;
        userDataFolder=dataFolder;
        window=new Form {
            Text=Language.T("VidBricks · 编辑器","VidBricks · Editor"),
            StartPosition=FormStartPosition.CenterParent,
            Width=1280,Height=820,MinimumSize=new System.Drawing.Size(640,420)
        };
        window.FormClosed+=(s,e)=>{closed=true;if(!worker.Stopped)worker.Stop();};
        var type=assembly.GetType("Microsoft.Web.WebView2.WinForms.WebView2",true);
        view=(Control)Activator.CreateInstance(type);
        view.Dock=DockStyle.Fill;
        var creationType=assembly.GetType("Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties",true);
        var creation=Activator.CreateInstance(creationType);
        creationType.GetProperty("UserDataFolder",BindingFlags.Instance|BindingFlags.Public).SetValue(creation,userDataFolder,null);
        var browserFolder=Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
        var browserExecutable=creationType.GetProperty("BrowserExecutableFolder",BindingFlags.Instance|BindingFlags.Public);
        if(browserExecutable!=null&&!String.IsNullOrEmpty(browserFolder))browserExecutable.SetValue(creation,browserFolder,null);
        var privateMode=creationType.GetProperty("IsInPrivateModeEnabled",BindingFlags.Instance|BindingFlags.Public);
        if(privateMode!=null)privateMode.SetValue(creation,true,null);
        var creationProperties=type.GetProperty("CreationProperties",BindingFlags.Instance|BindingFlags.Public);
        if(creationProperties==null)throw new MissingMemberException(type.FullName,"CreationProperties");
        creationProperties.SetValue(view,creation,null);
        window.Controls.Add(view);
        var initialized=type.GetEvent("CoreWebView2InitializationCompleted",BindingFlags.Instance|BindingFlags.Public);
        if(initialized==null) throw new InvalidOperationException(Language.T("WebView2 初始化事件不可用。","WebView2 initialization event is unavailable."));
        initializationHandler=EventHandler(this,initialized,"OnInitialized");
        initialized.AddEventHandler(view,initializationHandler);
        initializationTimer=new System.Windows.Forms.Timer { Interval=30000 };
        initializationTimer.Tick+=(s,e)=>{
            initializationTimer.Stop();
            if(!Initialized&&!closed)ShowError(new TimeoutException(Language.T("WebView2 初始化超时。","WebView2 initialization timed out.")));
        };
        initializationTimer.Start();
        window.Shown+=(s,e)=>{
            try {
                var source=type.GetProperty("Source",BindingFlags.Instance|BindingFlags.Public);
                if(source==null) throw new InvalidOperationException(Language.T("WebView2 导航属性不可用。","WebView2 navigation is unavailable."));
                source.SetValue(view,new Uri(browserUrl),null);
            } catch(Exception error) { ShowError(error); }
        };
        window.FormClosing+=(s,e)=>{
            closed=true;
            if(initialized!=null && initializationHandler!=null) initialized.RemoveEventHandler(view,initializationHandler);
        };
    }

    internal static WebView2Host Open(Form owner,Workspace worker,string url)
    {
        if(!Workspace.FileBrowserUrl(url)) throw new InvalidDataException(Language.T("文件编辑器地址无效。","Invalid file editor URL."));
        var assembly=LoadAssembly();
        if(assembly==null) throw new InvalidOperationException(Language.T(
            "缺少内置 WebView2 组件，请重新安装 VidBricks。",
            "The embedded WebView2 component is missing. Reinstall VidBricks."));
        var dataFolder=NewUserDataFolder();
        try {
            var host=new WebView2Host(owner,worker,url,assembly,dataFolder);
            host.window.Show(owner);
            return host;
        } catch {
            RemoveUserDataFolder(dataFolder);
            throw;
        }
    }

    void ShowError(Exception error)
    {
        if(initializationTimer!=null)initializationTimer.Stop();
        var message=RuntimeErrorMessage(error);
        LastError=message;
        if(Environment.GetEnvironmentVariable("VIDBRICKS_SUPPRESS_WEBVIEW2_ERROR")!="1")
            try { MessageBox.Show(window,message,Language.T("无法打开内置编辑器","Cannot open embedded editor"),MessageBoxButtons.OK,MessageBoxIcon.Error); }
            catch(InvalidOperationException) {}
        try { if(!window.IsDisposed)window.Close(); } catch(InvalidOperationException) {}
    }

    internal static string RuntimeErrorMessage(Exception error)
    {
        var inner=error is TargetInvocationException && error.InnerException!=null?error.InnerException:error;
        var message=inner==null?"":inner.Message??"";
        var hresult=inner==null?0:inner.HResult;
        if(message.IndexOf("WebView2",StringComparison.OrdinalIgnoreCase)>=0 ||
           message.IndexOf("runtime",StringComparison.OrdinalIgnoreCase)>=0 ||
           message.IndexOf("0x800",StringComparison.OrdinalIgnoreCase)>=0 || hresult==unchecked((int)0x80040154))
            return Language.T("未检测到 Microsoft Edge WebView2 Runtime，请安装 Evergreen Runtime 后重试。",
                "Microsoft Edge WebView2 Runtime is required. Install the Evergreen Runtime and try again.");
        return message.Length>0?message:Language.T("内置编辑器初始化失败。","The embedded editor could not be initialized.");
    }

    void OnInitialized(object sender,object args)
    {
        var error=Property(args,"InitializationException") as Exception;
        if(error!=null) { ShowError(error); return; }
        try {
            core=Property(view,"CoreWebView2");
            if(core==null) throw new InvalidOperationException(Language.T("WebView2 核心对象不可用。","WebView2 core is unavailable."));
            var settings=Property(core,"Settings");
            var webMessages=settings==null?null:settings.GetType().GetProperty("IsWebMessageEnabled",BindingFlags.Instance|BindingFlags.Public);
            if(webMessages!=null)webMessages.SetValue(settings,true,null);
            var received=core.GetType().GetEvent("WebMessageReceived",BindingFlags.Instance|BindingFlags.Public);
            if(received==null) throw new InvalidOperationException(Language.T("WebView2 消息通道不可用。","WebView2 message channel is unavailable."));
            messageHandler=EventHandler(this,received,"OnMessage");
            received.AddEventHandler(core,messageHandler);
            Initialized=true;
            if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
                try { Console.Error.WriteLine("WebView2 initialized and web messages enabled"); } catch { }
            if(initializationTimer!=null)initializationTimer.Stop();
        } catch(Exception ex) { ShowError(ex); }
    }

    internal async Task<string> Evaluate(string script)
    {
        if(IsClosed || core==null) throw new InvalidOperationException(Language.T("WebView2 尚未初始化。","WebView2 is not initialized."));
        var task=Call(core,"ExecuteScriptAsync",script) as Task<string>;
        if(task==null) throw new InvalidOperationException(Language.T("WebView2 脚本接口不可用。","WebView2 script execution is unavailable."));
        return await task;
    }

    void OnMessage(object sender,object args)
    {
        string requestId="";
        try {
            var message=Call(args,"TryGetWebMessageAsString") as string;
            if(String.IsNullOrEmpty(message)) return;
            if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
                try { Console.Error.WriteLine("WebView2 message received"); } catch { }
            var request=Json.DeserializeObject(message) as Dictionary<string,object>;
            if(request==null)return;
            var type=Convert.ToString(request.ContainsKey("type")?request["type"]:null);
            if(type!="fetch"&&type!="cancel")return;
            var id=Convert.ToString(request.ContainsKey("id")?request["id"]:null);
            requestId=id;
            var url=Convert.ToString(request.ContainsKey("url")?request["url"]:null);
            if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
                try { Console.Error.WriteLine("WebView2 request "+type+" "+url); } catch { }
            if(String.IsNullOrEmpty(id)||(type=="fetch"&&(String.IsNullOrEmpty(url)||!url.StartsWith("/",StringComparison.Ordinal))))
                throw new InvalidDataException(Language.T("内置编辑器请求无效。","Invalid embedded editor request."));
            var token=Convert.ToString(request.ContainsKey("token")?request["token"]:null);
            if(String.IsNullOrEmpty(worker.FileTransportToken) || !String.Equals(token,worker.FileTransportToken,StringComparison.Ordinal))
                throw new UnauthorizedAccessException(Language.T("内置编辑器通道未授权。","Embedded editor channel is unauthorized."));
            worker.SendFileRequest(message);
        } catch(Exception error) {
            if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
                try { Console.Error.WriteLine("WebView2 message failed: "+error.Message); } catch { }
            Post(new FileTransportResponse { id=requestId,error=error.Message,status=500 });
        }
    }

    internal void Receive(FileTransportResponse response)
    {
        if(IsClosed || response==null) return;
        if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
            try { Console.Error.WriteLine("WebView2 response "+response.status+" "+(String.IsNullOrEmpty(response.error)?"ok":"error")); } catch { }
        var result=new Dictionary<string,object>();
        result["id"]=response.id;
        result["ok"]=String.IsNullOrEmpty(response.error);
        result["status"]=response.status;
        result["headers"]=response.headers??new Dictionary<string,string>();
        result["body"]=response.body??"";
        if(!String.IsNullOrEmpty(response.error)) result["error"]=response.error;
        Post(result);
    }

    void Post(object result)
    {
        if(IsClosed || core==null) return;
        try {
            Call(core,"PostWebMessageAsJson",Json.Serialize(result));
            if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
                try { Console.Error.WriteLine("WebView2 response posted"); } catch { }
        }
        catch(Exception error) {
            if(Environment.GetEnvironmentVariable("VIDBRICKS_WEBVIEW2_VERBOSE")=="1")
                try { Console.Error.WriteLine("WebView2 response post failed: "+error.Message); } catch { }
            /* The window may have closed between the check and the call. */
        }
    }

    internal void Focus()
    {
        if(IsClosed)return;
        if(window.WindowState==FormWindowState.Minimized)window.WindowState=FormWindowState.Normal;
        window.Activate();
    }

    public void Dispose()
    {
        if(initializationTimer!=null)initializationTimer.Stop();
        if(closed && view.IsDisposed) { RemoveUserDataFolder(userDataFolder); return; }
        closed=true;
        try { window.Close(); } catch(InvalidOperationException) {}
        try { view.Dispose(); } finally {
            try { window.Dispose(); } finally { RemoveUserDataFolder(userDataFolder); }
        }
    }
}
