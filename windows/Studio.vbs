Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
command = """" & files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "Studio.cmd") & """"
shell.Run command, 0, False
