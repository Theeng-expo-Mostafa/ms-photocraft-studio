Option Explicit
Dim shell, fso, root, bat, args, i
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
bat = root & "\launch-photocraft-mcp.bat"
args = ""
For i = 0 To WScript.Arguments.Count - 1
    args = args & " """ & Replace(WScript.Arguments(i), """", """""") & """"
Next
shell.CurrentDirectory = root
shell.Run """" & bat & """" & args, 0, False
