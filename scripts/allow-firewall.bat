@echo off
echo Windows Firewall orqali 3737-portni BARCHA tarmoqlar (Wi-Fi Public/Private) uchun ochish...
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Administrator huquqi so'ralmoqda...
  powershell -NoProfile -Command "Start-Process '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall delete rule name="Essential AI Mentor (Port 3737)" >nul 2>&1
netsh advfirewall firewall add rule name="Essential AI Mentor (Port 3737)" dir=in action=allow protocol=TCP localport=3737 profile=any
echo Tayyor! Endi bir xil Wi-Fi tarmog'idagi telefondan kirishingiz mumkin.
pause
