Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
command = """" & files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "VidBricks.exe") & """"
shell.Run command, 1, False
