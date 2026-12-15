$ErrorActionPreference = 'Stop'
$script:LabTest = $true
. "$PSScriptRoot\ProjectivyBridge-Lab.ps1"
$script:OutputRoot = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory $script:OutputRoot | Out-Null
$script:AdbPath = Join-Path $script:OutputRoot 'fake.exe'
Add-Type -OutputAssembly $script:AdbPath -OutputType ConsoleApplication -TypeDefinition @'
using System;
public class Fake {
 public static void Main(string[] args) {
   string cmd=string.Join(" ",args);
   if(cmd.Contains("@sample")) Console.WriteLine("@sample\n10.00 1.00\nMemAvailable: 204800 kB\ncpu 1 2 3 4\nPID RSS NAME\n70 130 app.test\n@end");
   else if(cmd.Contains("logcat")) Console.WriteLine("10.000 200 200 I FireHomeBridge: homewatch: HOME antecipado validado");
   else if(cmd.Contains("getevent -lt")) Console.WriteLine("[ 10.100] /dev/input/event0: EV_KEY KEY_HOME DOWN");
   else if(cmd.Contains("dumpsys window windows |")) Console.WriteLine("mCurrentFocus=abc");
   else if(cmd.Contains("meminfo")) {Console.WriteLine("Total PSS by process:\n  4,096K: app.test (pid 70)");return;}
   else {Console.WriteLine("10.00 1.00");return;}
   Console.Out.Flush();
   System.Threading.Thread.Sleep(25000);
 }
}
'@
$script:DeviceMap['fake'] = @{State='device'}
[void]$script:comboDevices.Items.Add('fake')
$script:comboDevices.SelectedIndex=0
foreach ($index in 0,6,9) {
    $script:comboScenario.SelectedIndex=$index
    Start-Capture
    if (-not $script:Capture) { throw $script:txtLog.Text }
    $dir=$script:Capture.Dir
    $expected = switch ($index) { 0 {3} 6 {2} 9 {4} }
    if ($script:Capture.Streams.Count -ne $expected) { throw 'Profile stream mismatch' }
    Start-Sleep -Seconds 1
    Finish-Capture
    foreach ($file in 'PAINEL.html','RELATORIO.txt','bridge-events-extract.txt','series-live.txt'){
        if (-not (Test-Path "$dir\$file") -or (Get-Item "$dir\$file").Length -lt 5) {throw "$file missing. $($script:txtLog.Text)"}
    }
    if (-not (Test-Path "$dir.zip")) { throw $script:txtLog.Text }
    if ($index -eq 0 -and (Test-Path "$dir\memory-dumpsys-pre.txt")) {throw 'Heavy snapshot in light mode'}
    $html=[IO.File]::ReadAllText("$dir\PAINEL.html")
    if ($html -notmatch 'id="payload">([A-Za-z0-9+/=]+)<') { throw 'Missing payload' }
    $session=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1])) | ConvertFrom-Json
    if ($session.series -notmatch '@sample' -or $session.log -notmatch 'FireHomeBridge' -or $session.issues) {throw "Invalid payload. $($session.issues)"}
    Write-Host "Validated profile $index"
}
$form.Dispose()
