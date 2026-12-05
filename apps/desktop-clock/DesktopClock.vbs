' Launches DesktopClock.ps1 with no console window.
' If the clock crashes (non-zero exit), it is restarted up to 3 times.
' A normal exit (menu > Exit, or another copy already running) returns 0 and stops here.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -STA -File """ & dir & "\DesktopClock.ps1"""

Sub WriteLog(msg)
    On Error Resume Next
    Set f = fso.OpenTextFile(dir & "\clock.log", 8, True)
    f.WriteLine Now & "  [launcher] " & msg
    f.Close
End Sub

WriteLog "start"
For attempt = 1 To 4
    rc = sh.Run(cmd, 0, True)
    If rc = 0 Then Exit For
    WriteLog "clock exited with code " & rc & " (attempt " & attempt & ")"
    WScript.Sleep 10000
Next
