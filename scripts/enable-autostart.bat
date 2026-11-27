@echo off
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "TARGET=%~dp0start-background.vbs"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut('%STARTUP%\EssentialAIMentor.lnk'); $sc.TargetPath = 'wscript.exe'; $sc.Arguments = '\"%TARGET%\"'; $sc.WorkingDirectory = '%~dp0..'; $sc.Description = 'Essential AI Mentor - Always-on 2-day vocabulary tutor'; $sc.Save()"
echo Essential AI Mentor Windows ishga tushganda avtomatik yonadigan qilib sozlandi!
echo Startup joyi: %STARTUP%\EssentialAIMentor.lnk
pause
