@echo off
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\EssentialAIMentor.lnk"
if exist "%LNK%" (
  del "%LNK%"
  echo Avtomatik ishga tushish o'chirildi.
) else (
  echo Avtomatik ishga tushish topilmadi.
)
pause
