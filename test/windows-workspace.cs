// Run only from the disposable staging folder. Never open the system browser.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading.Tasks;

internal static class WorkspaceSmoke
{
    static async Task<Reply> Check(string mode,string path,string source="")
    {
        using(var worker=new Workspace()) {
            bool ready=false;
            var work=worker.Run(mode,path,source,msg=>{
                if(msg.fileTransport!=null) {
                    ready=(msg.fileTransport.transport=="file-bearer" || msg.fileTransport.transport=="desktop") &&
                        !String.IsNullOrEmpty(msg.fileTransport.token) &&
                        Workspace.FileBrowserUrl(msg.fileTransport.browserUrl);
                    worker.Stop();
                    return;
                }
                if(msg.ready==null) return;
                ready=Workspace.StudioUrl(msg.ready);
                worker.Stop();
            });
            if(await Task.WhenAny(work,Task.Delay(100000))!=work) throw new Exception("Workspace timeout "+mode);
            var reply=await work;
            if((mode=="new"||mode=="migrate"||mode=="open")&&!ready) throw new Exception("No valid editor address "+mode);
            return reply;
        }
    }

    static async Task Test(string original,string root)
    {
        var target=Path.Combine(root,"工程 & 1");
        var converted=Path.Combine(root,"迁移 副本");
        var plan=await Check("inspect",original);
        if(!plan.migrate || plan.layers!=10) throw new Exception("Legacy manifest not detected");
        await Check("new",target);
        if((await Check("inspect",target)).migrate) throw new Exception("New manifest misidentified");
        await Check("open",target);
        await Check("migrate",converted,original);
        if(!File.Exists(Path.Combine(converted,"migration-report.json")) || (await Check("inspect",converted)).migrate)
            throw new Exception("Migration did not produce an editable copy");
        var tools=await Check("renderer","");
        if(String.IsNullOrWhiteSpace(tools.message)) throw new Exception("Expected renderer status");
    }

    static void Main(string[] args)
    {
        var root=Directory.CreateDirectory(Path.Combine(Path.GetTempPath(),"Studio-"+Guid.NewGuid().ToString("N"))).FullName;
        var socket=new TcpListener(IPAddress.Loopback,0);
        socket.Start();
        Environment.SetEnvironmentVariable("VIDBRICKS_PORT",((IPEndPoint)socket.LocalEndpoint).Port.ToString());
        socket.Stop();
        Environment.SetEnvironmentVariable("VIDBRICKS_HOME",Path.Combine(root,"state"));
        Environment.SetEnvironmentVariable("VIDBRICKS_SYSTEM_PI","off");
        Environment.SetEnvironmentVariable("npm_config_offline","true");
        try {
            Test(args[0],root).GetAwaiter().GetResult();
            Console.WriteLine("Windows workspace: inspect, new, reopen, migrate, renderer and shutdown OK");
        } finally {
            var info=new ProcessStartInfo(Workspace.Node,@"agent\bin.mjs stop") {
                UseShellExecute=false,WorkingDirectory=Workspace.Root,CreateNoWindow=true
            };
            using(var stop=Process.Start(info))stop.WaitForExit(15000);
            for(int i=0;;i++) {
                try { Directory.Delete(root,true); break; }
                catch(IOException) { if(i==9)throw; System.Threading.Thread.Sleep(300); }
            }
        }
    }
}
