# ProjectivyBridge Lab 1.0 RC
# Windows PowerShell 5.1+ | Read-only ADB diagnostics. No root, no settings changes.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

# O PS2EXE fornece $ScriptRoot; na execução normal, usamos $PSScriptRoot.
$script:AppRoot = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($script:AppRoot)) { $script:AppRoot = $ScriptRoot }
if ([string]::IsNullOrWhiteSpace($script:AppRoot)) { $script:AppRoot = [AppDomain]::CurrentDomain.BaseDirectory }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.Windows.Forms.Application]::SetUnhandledExceptionMode([System.Windows.Forms.UnhandledExceptionMode]::CatchException)
[System.Windows.Forms.Application]::Add_ThreadException({
    param($sender, $eventArgs)
    try {
        if ($eventArgs -and $eventArgs.Exception) {
            Add-UiLog ('Erro interceptado na interface: ' + $eventArgs.Exception.Message) 'ERROR'
            Set-Status 'Erro capturado (veja o log).' 'Firebrick'
        }
    } catch { }
})

function Read-TextShared {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return '' }
    $fs = $null; $sr = $null
    try {
        $fs = New-Object System.IO.FileStream($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8, $true)
        return $sr.ReadToEnd()
    } catch {
        return ''
    } finally {
        if ($sr) { $sr.Dispose() }
        if ($fs) { $fs.Dispose() }
    }
}

$script:Busy = $false
$script:AdbPath = $null
$script:SelectedSerial = $null
$script:Capture = $null
$script:ElapsedSeconds = 0
$script:MaxCaptureSeconds = 0
$script:DeviceMap = @{}
$script:OutputRoot = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\Relatorios'
$script:ProbePackage = 'com.projectivybridge.labprobe'
$script:ProbeSessionId = $null
$script:ProbeApkPath = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\Recursos\BridgeLabProbe.apk'
if (-not (Test-Path -LiteralPath $script:ProbeApkPath)) {
    $localProbeApk = Join-Path $script:AppRoot 'Sonda\app\build\outputs\apk\debug\app-debug.apk'
    if (Test-Path -LiteralPath $localProbeApk) { $script:ProbeApkPath = $localProbeApk }
}
if (-not (Test-Path $script:OutputRoot)) { New-Item -ItemType Directory -Path $script:OutputRoot -Force | Out-Null }

function Add-UiLog {
    param([string]$Message, [string]$Level = 'INFO')
    $stamp = (Get-Date).ToString('HH:mm:ss')
    $line = "[$stamp] [$Level] $Message"
    if ($script:txtLog -and -not $script:txtLog.IsDisposed) {
        $color = switch ($Level) {
            'SUCCESS' { [System.Drawing.Color]::FromArgb(74, 222, 128) }
            'WARN'    { [System.Drawing.Color]::FromArgb(251, 191, 36) }
            'ERROR'   { [System.Drawing.Color]::FromArgb(248, 113, 113) }
            default   { [System.Drawing.Color]::FromArgb(203, 213, 225) }
        }
        $script:txtLog.SelectionStart = $script:txtLog.TextLength
        $script:txtLog.SelectionLength = 0
        $script:txtLog.SelectionColor = $color
        $script:txtLog.AppendText($line + [Environment]::NewLine)
        $script:txtLog.SelectionColor = $script:txtLog.ForeColor
        $script:txtLog.SelectionStart = $script:txtLog.TextLength
        $script:txtLog.ScrollToCaret()
    }
}

function Set-Status {
    param([string]$Text, [string]$Color = 'SteelBlue')
    if ($script:lblStatus -and -not $script:lblStatus.IsDisposed) {
        $mapped = switch ($Color) {
            'SeaGreen'   { [System.Drawing.Color]::FromArgb(74, 222, 128) }
            'DarkOrange' { [System.Drawing.Color]::FromArgb(251, 191, 36) }
            'Firebrick'  { [System.Drawing.Color]::FromArgb(248, 113, 113) }
            'SteelBlue'  { [System.Drawing.Color]::FromArgb(56, 189, 248) }
            default      { [System.Drawing.Color]::FromName($Color) }
        }
        $script:lblStatus.Text = $Text
        $script:lblStatus.ForeColor = $mapped
    }
}

function Find-Adb {
    $candidates = New-Object System.Collections.Generic.List[string]
    $cmd = Get-Command adb.exe -ErrorAction SilentlyContinue
    if ($cmd) { $candidates.Add($cmd.Source) }
    if ($env:ANDROID_HOME) { $candidates.Add((Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe')) }
    if ($env:ANDROID_SDK_ROOT) { $candidates.Add((Join-Path $env:ANDROID_SDK_ROOT 'platform-tools\adb.exe')) }
    if ($env:LOCALAPPDATA) { $candidates.Add((Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe')) }
    if ($env:LOCALAPPDATA) {
        $sdkLocator = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\android-sdk-root.txt'
        if (Test-Path -LiteralPath $sdkLocator) {
            $sdkRootFromCache = (Get-Content -LiteralPath $sdkLocator -Raw).Trim()
            if ($sdkRootFromCache) { $candidates.Add((Join-Path $sdkRootFromCache 'platform-tools\adb.exe')) }
        }
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\android-sdk\platform-tools\adb.exe'))
    }
    if ($env:USERPROFILE) {
        $candidates.Add((Join-Path $env:USERPROFILE 'Downloads\platform-tools\adb.exe'))
        $candidates.Add((Join-Path $env:USERPROFILE 'Downloads\ProjectivyBridge-Dependencias\platform-tools\adb.exe'))
    }
    $candidates.Add('C:\ProjectivyBridge-Dependencias\platform-tools\adb.exe')
    $candidates.Add('C:\ProjectivyBridge-Dependencias\android-sdk\platform-tools\adb.exe')
    $candidates.Add('C:\ProjectivyBridge-Dependencias\adb.exe')
    $candidates.Add((Join-Path $script:AppRoot 'platform-tools\adb.exe'))
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return (Resolve-Path -LiteralPath $candidate).Path }
    }
    return $null
}

function Invoke-AdbText {
    param(
        [string]$Serial,
        [string[]]$Arguments,
        [int]$TimeoutSeconds = 25
    )
    if (-not $script:AdbPath) { throw 'ADB não foi localizado. Use Localizar ADB ou Baixar ADB.' }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $script:AdbPath
    $quoted = @()
    foreach ($arg in $Arguments) {
        if ($arg -match '[\s"]') { $quoted += ('"' + ($arg -replace '"','\"') + '"') }
        else { $quoted += $arg }
    }
    $argsLine = @()
    if ($Serial) { $argsLine += @('-s', $Serial) }
    $argsLine += $quoted
    $psi.Arguments = ($argsLine -join ' ')
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    [void]$p.Start()
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $errTask = $p.StandardError.ReadToEndAsync()
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while (-not $p.WaitForExit(120)) {
        [System.Windows.Forms.Application]::DoEvents()
        if ([DateTime]::UtcNow -gt $deadline) {
            try { $p.Kill() } catch { }
            throw "ADB excedeu o limite de $TimeoutSeconds segundos: $($Arguments -join ' ')"
        }
    }
    $stdout = $outTask.Result
    $stderr = $errTask.Result
    if ($stderr) { $stdout += [Environment]::NewLine + '[stderr] ' + $stderr }
    return [pscustomobject]@{ Text = $stdout; ExitCode = $p.ExitCode }
}

function Save-AdbCommand {
    param([string]$Serial, [string[]]$Arguments, [string]$Path, [int]$TimeoutSeconds = 30)
    $r = Invoke-AdbText -Serial $Serial -Arguments $Arguments -TimeoutSeconds $TimeoutSeconds
    [System.IO.File]::WriteAllText($Path, $r.Text, ([System.Text.UTF8Encoding]::new($true)))
    return $r
}

function Get-SelectedDevice {
    if (-not $script:comboDevices.SelectedItem) { throw 'Selecione um Fire Stick conectado.' }
    $item = [string]$script:comboDevices.SelectedItem
    $serial = ($item -split '\s+')[0]
    if (-not $script:DeviceMap.ContainsKey($serial)) { throw 'O dispositivo selecionado não está mais disponível. Atualize a lista.' }
    if ($script:DeviceMap[$serial].State -ne 'device') { throw "O dispositivo está em estado '$($script:DeviceMap[$serial].State)', não pronto para diagnóstico." }
    return $serial
}

function Refresh-AdbDevices {
    try {
        if (-not $script:AdbPath) { $script:AdbPath = Find-Adb }
        if (-not $script:AdbPath) {
            Set-Status 'ADB não encontrado — localize ou baixe o Platform-Tools.' 'DarkOrange'
            Add-UiLog 'ADB não encontrado. O laboratório pode baixá-lo pelo botão correspondente.' 'WARN'
            return
        }
        $r = Invoke-AdbText -Arguments @('devices','-l') -TimeoutSeconds 10
        $script:comboDevices.Items.Clear()
        $script:DeviceMap = @{}
        foreach ($line in ($r.Text -split "`r?`n")) {
            if ($line -match '^\s*(\S+)\s+(device|unauthorized|offline)(.*)$') {
                $serial = $matches[1]
                $state = $matches[2]
                $detail = $matches[3].Trim()
                $script:DeviceMap[$serial] = [pscustomobject]@{ State = $state; Detail = $detail }
                $display = "$serial  [$state]  $detail".Trim()
                [void]$script:comboDevices.Items.Add($display)
            }
        }
        if ($script:comboDevices.Items.Count -gt 0) { $script:comboDevices.SelectedIndex = 0 }
        $ready = @($script:DeviceMap.Values | Where-Object { $_.State -eq 'device' }).Count
        Set-Status "$ready dispositivo(s) ADB pronto(s)." 'SeaGreen'
        Add-UiLog "Lista ADB atualizada: $ready dispositivo(s) autorizado(s)."
    } catch {
        Set-Status 'Falha ao consultar ADB.' 'Firebrick'
        Add-UiLog $_.Exception.Message 'ERROR'
    }
}

function Show-TextPrompt {
    param([string]$Title, [string]$Prompt, [string]$DefaultValue = '')
    $f = New-Object System.Windows.Forms.Form
    $f.Text = $Title
    $f.ClientSize = New-Object System.Drawing.Size(440, 146)
    $f.StartPosition = 'CenterParent'
    $f.FormBorderStyle = 'FixedDialog'
    $f.MaximizeBox = $false
    $f.MinimizeBox = $false
    $f.BackColor = [System.Drawing.Color]::FromArgb(14, 20, 29)
    $f.ForeColor = [System.Drawing.Color]::FromArgb(230, 236, 244)
    $f.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
    if ($script:AppIcon) { $f.Icon = $script:AppIcon }

    $l = New-Object System.Windows.Forms.Label
    $l.Text = $Prompt
    $l.Location = New-Object System.Drawing.Point(16, 14)
    $l.Size = New-Object System.Drawing.Size(408, 22)
    $l.ForeColor = [System.Drawing.Color]::FromArgb(183, 198, 216)

    $tWrap = New-Object System.Windows.Forms.Panel
    $tWrap.Location = New-Object System.Drawing.Point(16, 42)
    $tWrap.Size = New-Object System.Drawing.Size(408, 28)
    $tWrap.Padding = New-Object System.Windows.Forms.Padding(6, 4, 6, 4)
    $tWrap.BackColor = [System.Drawing.Color]::FromArgb(22, 32, 46)
    $tWrap.Add_Paint({
        param($s, $e)
        $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(38, 53, 73), 1)
        try { $e.Graphics.DrawRectangle($pen, 0, 0, $s.Width - 1, $s.Height - 1) } finally { $pen.Dispose() }
    })

    $t = New-Object System.Windows.Forms.TextBox
    $t.Text = $DefaultValue
    $t.Dock = 'Fill'
    $t.BorderStyle = 'None'
    $t.BackColor = [System.Drawing.Color]::FromArgb(22, 32, 46)
    $t.ForeColor = [System.Drawing.Color]::White
    $t.Font = New-Object System.Drawing.Font('Consolas', 10)
    $tWrap.Controls.Add($t)

    $ok = New-Object System.Windows.Forms.Button
    $ok.Text = 'Confirmar'
    $ok.Location = New-Object System.Drawing.Point(228, 92)
    $ok.Size = New-Object System.Drawing.Size(94, 32)
    $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
    Set-ButtonStyle $ok ([System.Drawing.Color]::FromArgb(31, 130, 99)) ([System.Drawing.Color]::FromArgb(38, 155, 118)) ([System.Drawing.Color]::FromArgb(52, 180, 138))

    $cancel = New-Object System.Windows.Forms.Button
    $cancel.Text = 'Cancelar'
    $cancel.Location = New-Object System.Drawing.Point(330, 92)
    $cancel.Size = New-Object System.Drawing.Size(94, 32)
    $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    Set-ButtonStyle $cancel ([System.Drawing.Color]::FromArgb(30, 43, 61)) ([System.Drawing.Color]::FromArgb(41, 58, 82)) ([System.Drawing.Color]::FromArgb(38, 53, 73))

    $f.Controls.AddRange(@($l, $tWrap, $ok, $cancel))
    $f.AcceptButton = $ok
    $f.CancelButton = $cancel
    if ($f.ShowDialog($script:form) -eq [System.Windows.Forms.DialogResult]::OK) { return $t.Text.Trim() }
    return $null
}

function Connect-WifiDevice {
    try {
        $address = Show-TextPrompt -Title 'Conectar por ADB Wi-Fi' -Prompt 'Informe o IP e a porta (ex.: 192.168.1.50:5555):' -DefaultValue '192.168.49.38:5555'
        if (-not $address) { return }
        if ($address -notmatch '^([\w.-]+):(\d{1,5})$') { throw 'Formato inválido. Use IP:porta, por exemplo 192.168.1.50:5555.' }
        Add-UiLog "Solicitando conexão ADB em $address..."
        $r = Invoke-AdbText -Arguments @('connect',$address) -TimeoutSeconds 20
        Add-UiLog $r.Text.Trim()
        Refresh-AdbDevices
    } catch { Add-UiLog $_.Exception.Message 'ERROR' }
}

function Locate-Adb {
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = 'Selecione adb.exe'; $dialog.Filter = 'Android Debug Bridge (adb.exe)|adb.exe|Executáveis (*.exe)|*.exe'
    if ($dialog.ShowDialog($script:form) -eq [System.Windows.Forms.DialogResult]::OK) {
        $script:AdbPath = $dialog.FileName
        Add-UiLog "ADB selecionado: $script:AdbPath"
        Refresh-AdbDevices
    }
}

function Download-Adb {
    try {
        $target = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\platform-tools'
        New-Item -ItemType Directory -Path $target -Force | Out-Null
        $zip = Join-Path $env:TEMP 'platform-tools-latest-windows.zip'
        Set-Status 'Baixando Android Platform-Tools...' 'DarkOrange'
        Add-UiLog 'Baixando Platform-Tools oficiais do Android (somente adb/fastboot).'
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zip -UseBasicParsing
        $extract = Join-Path $env:TEMP ('pbl-adb-' + [guid]::NewGuid().ToString('N'))
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $extract)
        $source = Join-Path $extract 'platform-tools'
        if (-not (Test-Path (Join-Path $source 'adb.exe'))) { throw 'O pacote baixado não contém adb.exe.' }
        if (Test-Path $target) { Remove-Item $target -Recurse -Force }
        Copy-Item $source $target -Recurse -Force
        $script:AdbPath = Join-Path $target 'adb.exe'
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        Remove-Item $extract -Recurse -Force -ErrorAction SilentlyContinue
        Add-UiLog 'ADB instalado no diretório local do laboratório.'
        Refresh-AdbDevices
    } catch {
        Set-Status 'Não foi possível baixar o ADB.' 'Firebrick'
        Add-UiLog $_.Exception.Message 'ERROR'
    }
}

function Save-DeviceSnapshot {
    param([string]$Serial, [string]$Directory, [string]$Suffix)
    $commands = @(
        @{ Name = 'device-properties'; Args = @('shell','for p in ro.product.model ro.product.brand ro.build.version.release ro.build.version.sdk ro.build.display.id ro.build.version.incremental ro.build.fingerprint; do echo "$p=$(getprop $p)"; done') },
        @{ Name = 'input-dumpsys'; Args = @('shell','dumpsys','input') },
        @{ Name = 'input-devices'; Args = @('shell','cat','/proc/bus/input/devices') },
        @{ Name = 'input-permissions'; Args = @('shell','ls -ld /dev/input 2>&1; ls -l /dev/input 2>&1') },
        @{ Name = 'shell-identity'; Args = @('shell','id') },
        @{ Name = 'input-getevent-capabilities'; Args = @('shell','getevent','-lp') },
        @{ Name = 'input-keylayout-hits'; Args = @('shell','grep -R -n -E "key 102|key 172" /system/usr/keylayout /vendor/usr/keylayout 2>/dev/null') },
        @{ Name = 'home-resolver'; Args = @('shell','cmd','package','resolve-activity','--brief','-a','android.intent.action.MAIN','-c','android.intent.category.HOME') },
        @{ Name = 'window-dumpsys'; Args = @('shell','dumpsys','window','windows') },
        @{ Name = 'window-policy'; Args = @('shell','dumpsys','window','policy') },
        @{ Name = 'activity-dumpsys'; Args = @('shell','dumpsys','activity','activities') },
        @{ Name = 'power-dumpsys'; Args = @('shell','dumpsys','power') },
        @{ Name = 'display-dumpsys'; Args = @('shell','dumpsys','display') },
        @{ Name = 'hdmi-control'; Args = @('shell','dumpsys','hdmi_control') },
        @{ Name = 'memory-proc'; Args = @('shell','cat','/proc/meminfo') },
        @{ Name = 'memory-dumpsys'; Args = @('shell','dumpsys','meminfo') },
        @{ Name = 'activity-processes'; Args = @('shell','dumpsys','activity','processes') },
        @{ Name = 'top-snapshot'; Args = @('shell','top','-n','1','-m','40') }
    )
    foreach ($entry in $commands) {
        $path = Join-Path $Directory ($entry.Name + '-' + $Suffix + '.txt')
        try {
            $null = Save-AdbCommand -Serial $Serial -Arguments $entry.Args -Path $path -TimeoutSeconds 35
            Add-UiLog "Coletado: $($entry.Name) ($Suffix)."
        } catch {
            [System.IO.File]::WriteAllText($path, 'COLETA FALHOU: ' + $_.Exception.Message)
            Add-UiLog "Falha ao coletar $($entry.Name): $($_.Exception.Message)" 'WARN'
        }
    }
}


function Test-ProbeInstalled {
    param([string]$Serial)
    $r = Invoke-AdbText -Serial $Serial -Arguments @('shell','pm','path',$script:ProbePackage) -TimeoutSeconds 12
    return ($r.Text -match 'package:')
}

function Install-Probe {
    try {
        $serial = Get-SelectedDevice
        if (-not (Test-Path -LiteralPath $script:ProbeApkPath)) {
            throw "APK da sonda não encontrado. Baixe novamente o executável Windows da mesma versão ou coloque o APK em $($script:ProbeApkPath)."
        }
        Add-UiLog 'Instalando/atualizando a sonda no Fire TV...'
        $r = Invoke-AdbText -Serial $serial -Arguments @('install','-r',$script:ProbeApkPath) -TimeoutSeconds 120
        Add-UiLog $r.Text.Trim()
        if ($r.ExitCode -ne 0 -or $r.Text -notmatch 'Success') { throw 'ADB não confirmou a instalação da sonda.' }
        Add-UiLog 'Sonda instalada. Abra o app e conceda Usage Stats; acessibilidade é opcional.' 'SUCCESS'
    } catch { Add-UiLog $_.Exception.Message 'ERROR' }
}

function Open-Probe {
    try {
        $serial = Get-SelectedDevice
        if (-not (Test-ProbeInstalled $serial)) { throw 'A sonda ainda não está instalada. Use Instalar sonda.' }
        $r = Invoke-AdbText -Serial $serial -Arguments @('shell','monkey','-p',$script:ProbePackage,'-c','android.intent.category.LAUNCHER','1') -TimeoutSeconds 20
        Add-UiLog 'Abrindo a sonda no Fire TV.'
    } catch { Add-UiLog $_.Exception.Message 'ERROR' }
}


function Write-TimeSync {
    param([string]$Serial,[string]$Directory,[string]$Label)
    try {
        $hostBefore = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $device = Invoke-AdbText -Serial $Serial -Arguments @('shell','cat','/proc/uptime') -TimeoutSeconds 10
        $hostAfter = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $line = [pscustomobject]@{ marker=$Label; host_utc_before_ms=$hostBefore; device_proc_uptime=$device.Text.Trim(); host_utc_after_ms=$hostAfter; host_midpoint_utc_ms=[int64](($hostBefore+$hostAfter)/2) }
        $path = Join-Path $Directory 'clock-sync.jsonl'
        [System.IO.File]::AppendAllText($path,(($line | ConvertTo-Json -Compress) + [Environment]::NewLine),([System.Text.UTF8Encoding]::new($false)))
    } catch { Add-UiLog ('Não foi possível criar marcador de sincronização: ' + $_.Exception.Message) 'WARN' }
}


function Add-EventMarker {
    param([string]$QuickLabel)
    $currentSession = $script:Capture
    try {
        if (-not $script:Capture) { throw 'Inicie uma sessão antes de marcar um evento.' }
        $label = $QuickLabel
        if (-not $label) { $label = Show-TextPrompt -Title 'Marcar evento observado' -Prompt 'O que acabou de acontecer? (ex.: HOME pressionado, Amazon apareceu, Projectivy apareceu)' -DefaultValue 'HOME pressionado' }
        if ([string]::IsNullOrWhiteSpace($label) -or $script:Capture -ne $currentSession -or $script:Busy) { return }
        $hostBefore = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $device = Invoke-AdbText -Serial $script:Capture.Serial -Arguments @('shell','cat','/proc/uptime') -TimeoutSeconds 8
        $hostAfter = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        if ($script:Capture -ne $currentSession -or $script:Busy) { return }
        if ($device.ExitCode -ne 0 -or $device.Text -notmatch '^\d+\.\d+') { throw 'Relógio do aparelho indisponível.' }
        $entry = [pscustomobject]@{ label=$label; host_utc_before_ms=$hostBefore; device_proc_uptime=$device.Text.Trim(); host_utc_after_ms=$hostAfter; host_midpoint_utc_ms=[int64](($hostBefore+$hostAfter)/2) }
        $markerPath = Join-Path $script:Capture.Dir 'event-markers.jsonl'
        [System.IO.File]::AppendAllText($markerPath,(($entry | ConvertTo-Json -Compress) + [Environment]::NewLine),([System.Text.UTF8Encoding]::new($false)))
        Add-UiLog ("Evento marcado: " + $label) 'SUCCESS'
    } catch { Add-UiLog $_.Exception.Message 'WARN' }
}

function Build-ProbeSummary {
    param([string]$Directory)
    $path = Join-Path $Directory 'probe-internal.jsonl'
    if (-not (Test-Path $path)) { return }
    $rows = New-Object System.Collections.Generic.List[object]
    foreach ($line in [System.IO.File]::ReadAllLines($path)) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try {
            $o = $line | ConvertFrom-Json
            $d = $o.data
            $rows.Add([pscustomobject]@{ wall_time_ms=$o.wall_time_ms; elapsed_realtime_ms=$o.elapsed_realtime_ms; source=$o.source; type=$o.type; package=$d.package; class=$d.class; event_type=$d.event_type; avail_mem_bytes=$d.avail_mem_bytes; total_mem_bytes=$d.total_mem_bytes; probe_pss_kb=$d.probe_pss_kb; low_memory=$d.low_memory })
        } catch { }
    }
    if ($rows.Count -gt 0) {
        $rows | Export-Csv -NoTypeInformation -Encoding UTF8 -Path (Join-Path $Directory 'probe-events.csv')
        $mem = @($rows | Where-Object { $_.type -eq 'memory_sample' })
        $acc = @($rows | Where-Object { $_.type -eq 'accessibility_event' })
        $usage = @($rows | Where-Object { $_.type -eq 'usage_event' })
        $summary = @('SONDA INTERNA — RESUMO',('Linhas válidas: ' + $rows.Count),('Amostras de memória: ' + $mem.Count),('Eventos de acessibilidade/janela: ' + $acc.Count),('Eventos UsageStats: ' + $usage.Count),'','Observação: eventos de acessibilidade dependem da ativação manual do serviço; UsageStats depende da autorização do usuário. Nenhum deles representa interceptação garantida do botão HOME.')
        [System.IO.File]::WriteAllLines((Join-Path $Directory 'SONDA-RESUMO.txt'),[string[]]$summary,[System.Text.UTF8Encoding]::new($true))
    }
}

function Start-ProbeCapture {
    param([string]$Serial,[string]$SessionId)
    try {
        if (-not (Test-ProbeInstalled $Serial)) { Add-UiLog 'Sonda APK não instalada; esta sessão continuará somente com ADB.' 'WARN'; return }
        $script:ProbeSessionId = $SessionId
        $apiResult = Invoke-AdbText -Serial $Serial -Arguments @('shell','getprop','ro.build.version.sdk') -TimeoutSeconds 10
        $api = 0
        if ($apiResult.Text -match '\d+') { $api = [int]$matches[0] }
        $startVerb = if ($api -ge 26) { 'start-foreground-service' } else { 'startservice' }
        $r = Invoke-AdbText -Serial $Serial -Arguments @('shell','am',$startVerb,'-n',($script:ProbePackage + '/.ProbeService'),'-a',($script:ProbePackage + '.START'),'--es','session_id',$SessionId) -TimeoutSeconds 20
        [System.IO.File]::WriteAllText((Join-Path $script:Capture.Dir 'probe-start.txt'),$r.Text)
        if ($r.ExitCode -ne 0 -or $r.Text -match '(?i)Error:|Permission Denial|Exception') {
            throw ('ADB não confirmou a inicialização da sonda: ' + $r.Text.Trim())
        }
        Add-UiLog 'Sonda interna acionada. Verifique se Usage Stats e, opcionalmente, acessibilidade foram concedidos.'
    } catch { Add-UiLog ('Não foi possível iniciar a sonda: ' + $_.Exception.Message) 'WARN' }
}

function Stop-AndPull-Probe {
    param([string]$Serial,[string]$Directory,[string]$SessionId)
    if (-not $SessionId) { return }
    try {
        if (-not (Test-ProbeInstalled $Serial)) { return }
        $null = Invoke-AdbText -Serial $Serial -Arguments @('shell','am','startservice','-n',($script:ProbePackage + '/.ProbeService'),'-a',($script:ProbePackage + '.STOP')) -TimeoutSeconds 15
        Start-Sleep -Milliseconds 1200
        $remote = '/sdcard/Android/data/' + $script:ProbePackage + '/files/sessions/' + $SessionId + '.jsonl'
        $local = Join-Path $Directory 'probe-internal.jsonl'
        $r = Invoke-AdbText -Serial $Serial -Arguments @('pull',$remote,$local) -TimeoutSeconds 30
        if (Test-Path $local) { Add-UiLog 'Registros da sonda interna sincronizados com a sessão.' 'SUCCESS' }
        else { [System.IO.File]::WriteAllText((Join-Path $Directory 'probe-pull-status.txt'),$r.Text); Add-UiLog 'A sonda não gerou arquivo acessível nesta sessão; veja probe-pull-status.txt.' 'WARN' }
    } catch { Add-UiLog ('Falha ao sincronizar registros da sonda: ' + $_.Exception.Message) 'WARN' }
}

function Start-LabStream {
    param($Session,[string]$Name,[string]$Command)
    if ($Session.Serial -notmatch '^[a-zA-Z0-9_.:%\[\]-]+$') { throw 'Identificador ADB inválido.' }
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo.FileName = $script:AdbPath
    $p.StartInfo.Arguments = "-s $($Session.Serial) $Command"
    $p.StartInfo.UseShellExecute = $false
    $p.StartInfo.CreateNoWindow = $true
    $p.StartInfo.RedirectStandardOutput = $true
    $p.StartInfo.RedirectStandardError = $true
    $dest = [IO.File]::Create((Join-Path $Session.Dir "$Name-live.txt"))
    $item = [pscustomobject]@{Name=$Name;Process=$p;File=$dest;Copy=$null;Errors=$null}
    $Session.Streams.Add($item)
    [void]$p.Start()
    $item.Errors = $p.StandardError.ReadToEndAsync()
    $item.Copy = $p.StandardOutput.BaseStream.CopyToAsync($dest)
}

function Stop-LabStreams {
    param($Session)
    foreach ($item in $Session.Streams) {
        try {
            $p = $item.Process
            if ($p.HasExited) { $Session.Issues.Add("Fluxo $($item.Name) interrompido antes do fim.") }
            else { $p.Kill() }
            if (-not $p.WaitForExit(3000) -or -not $item.Copy.Wait(3000) -or -not $item.Errors.Wait(3000)) { throw 'Tempo excedido.' }
            $err = $item.Errors.Result
            [IO.File]::WriteAllText((Join-Path $Session.Dir ($item.Name+'-stderr.txt')),$err)
            if ($err.Trim()) { $Session.Issues.Add("Consulte $($item.Name)-stderr.txt.") }
        } catch { $Session.Issues.Add("Fluxo $($item.Name) incompleto.") }
        finally { $item.File.Dispose(); $item.Process.Dispose() }
    }
    $Session.Streams.Clear()
}

function Save-LabState {
    param($Session,$Suffix)
    if ($Session.Mode -eq 'Leve') { return }
    $commands = [ordered]@{'cpu'='cpuinfo';'memory-dumpsys'='meminfo'}
    if ($Session.Mode -eq 'Profundo') {
        $commands.Remove('memory-dumpsys')
        $commands['jobs']='jobscheduler'
        $commands['services']='activity services'
    }
    foreach ($entry in $commands.GetEnumerator()) {
        try {
            $res = Save-AdbCommand -Serial $Session.Serial -Arguments @('shell','dumpsys',$entry.Value) -Path (Join-Path $Session.Dir ($entry.Key+'-'+$Suffix+'.txt')) -TimeoutSeconds 25
            if ($res.ExitCode -ne 0 -or $res.Text -match 'Permission Denial|Permission denied') { throw 'Acesso indisponível' }
        } catch { $Session.Issues.Add("Falha em $($entry.Key) ($Suffix).") }
    }
    if ($Session.Mode -eq 'Profundo') { Save-DeviceSnapshot -Serial $Session.Serial -Directory $Session.Dir -Suffix $Suffix }
}

function Start-LabMonitoring {
    param($Session)
    $log = 'logcat -v monotonic -b main -b system -b crash -b events -T 1'
    if ($Session.Mode -ne 'Profundo') {
        $log += ' ActivityManager:I ActivityTaskManager:I WindowManager:I AndroidRuntime:E FireHomeBridge:V ProjectivyBridge:V RamGuardian:V am_anr:I am_crash:I am_proc_start:I am_proc_died:I lowmemorykiller:I *:S'
    }
    Start-LabStream $Session logcat $log
    if ($Session.Mode -ne 'Diagnóstico') { Start-LabStream $Session getevent 'shell getevent -lt' }
    $probe = 'echo @sample; cat /proc/uptime; grep -E ''^(MemTotal|MemAvailable|SwapFree):'' /proc/meminfo; head -n 1 /proc/stat'
    $interval = 15
    if ($Session.Mode -ne 'Leve') {
        $probe += '; ps -A -o PID,RSS,NAME 2>/dev/null || ps -A'
        $interval = 10
    }
    if ($Session.Mode -eq 'Profundo') {
        $interval = 5
        Start-LabStream $Session focus 'shell "for i in $(seq 1 620); do cat /proc/uptime; dumpsys window windows | grep -E ''mCurrentFocus|mFocusedApp''; sleep 2; done"'
    }
    # Limit remote lifetime even if the host disappears. No sh -c double parsing.
    $loop = 'shell "i=0; while [ $i -lt '+([int](1200/$interval)+3)+' ]; do '+$probe+'; echo @end; i=$((i+1)); sleep '+$interval+'; done"'
    Start-LabStream $Session series $loop
}

function Write-LabDashboard {
    param($Session)
    $data = [ordered]@{schema=1; mode=$Session.Mode; scenario=$Session.Scenario; stamp=$Session.Started.ToString('s'); device=$Session.Device}
    $map = @{series='series-live.txt';pre='memory-dumpsys-pre.txt';post='memory-dumpsys-post.txt';cpu='cpu-post.txt';markers='event-markers.jsonl'}
    foreach ($entry in $map.GetEnumerator()) { $data[$entry.Key] = Read-TextShared (Join-Path $Session.Dir $entry.Value) }
    $path = Join-Path $Session.Dir 'logcat-live.txt'
    $lines = New-Object Text.StringBuilder
    if (Test-Path -LiteralPath $path) {
        foreach ($line in [IO.File]::ReadLines($path)) {
            if ($line -match 'START u\d+ |Displayed |ANR in |FATAL EXCEPTION|am_(anr|crash|proc_died|proc_start):|lowmemorykiller|ramGuardian: trim=|homewatch: HOME antecipado validado') {
                if ($lines.Length -gt 4000000) { $Session.Issues.Add('Eventos limitados no painel. Consulte o log bruto.'); break }
                [void]$lines.AppendLine($line)
            }
        }
    }
    $data.homeKeys = @()
    $keyPath = Join-Path $Session.Dir 'getevent-live.txt'
    if (Test-Path $keyPath) {
        $data.homeKeys = @([IO.File]::ReadLines($keyPath) | Where-Object { $_ -match 'EV_KEY\s+(KEY_HOME|KEY_HOMEPAGE|0066|00ac)\s+(DOWN|00000001)\s*$' } | Select-Object -First 300)
    }
    $data.log = $lines.ToString()
    $data.framed = $true
    $data.issues = $Session.Issues -join ' '
    $template = '__LAB_TEMPLATE__'
    if ($template.StartsWith('__LAB_')) { $template = [IO.File]::ReadAllText((Join-Path $script:AppRoot 'Painel.html')) }
    else { $template = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($template)) }
    $payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Depth 4 -Compress)))
    [IO.File]::WriteAllText((Join-Path $Session.Dir 'PAINEL.html'),$template.Replace('__SESSION__',$payload))
}

function Save-LabScreen {
    if ($script:Busy) { return }
    $p = New-Object System.Diagnostics.Process
    try {
        $serial = Get-SelectedDevice
        if ($serial -notmatch '^[a-zA-Z0-9_.:%\[\]-]+$') { throw 'Dispositivo inválido' }
        $p.StartInfo.FileName = $script:AdbPath
        $p.StartInfo.Arguments = "-s $serial exec-out screencap -p"
        $p.StartInfo.UseShellExecute = $false
        $p.StartInfo.CreateNoWindow = $true
        $p.StartInfo.RedirectStandardOutput = $true
        $p.StartInfo.RedirectStandardError = $true
        [void]$p.Start()
        $mem = New-Object IO.MemoryStream
        $err = $p.StandardError.ReadToEndAsync()
        $task = $p.StandardOutput.BaseStream.CopyToAsync($mem)
        if (-not $p.WaitForExit(8000)) { $p.Kill(); throw 'Tempo de captura excedido' }
        if (-not $task.Wait(2000) -or $p.ExitCode -or $mem.Length -lt 32 -or [BitConverter]::ToString($mem.ToArray(),0,8) -ne '89-50-4E-47-0D-0A-1A-0A') { throw 'PNG indisponível' }
        $path = Join-Path $script:OutputRoot ('Tela_'+(Get-Date -Format 'yyyyMMdd_HHmmss_fff')+'.png')
        [IO.File]::WriteAllBytes($path,$mem.ToArray())
        Add-UiLog "Tela salva fora do ZIP em $path" 'SUCCESS'
    } catch { Add-UiLog $_.Exception.Message 'WARN' }
    finally { $p.Dispose(); if ($mem) { $mem.Dispose() } }
}

function Set-LabLock {
    param([bool]$Locked)
    foreach ($control in @($btnSnapshot,$btnConnect,$btnRefresh,$btnLocate,$btnDownload,$btnInstallProbe,$btnOpenProbe,$btnCompare,$script:comboDevices,$script:comboScenario,$script:comboDuration,$script:btnStart)) {
        $control.Enabled = -not $Locked
    }
    $btnMark.Enabled = $Locked
    $script:btnStop.Enabled = $Locked
}

function Start-Capture {
    if ($script:Busy -or $script:Capture) { return }
    $script:Busy = $true
    Set-LabLock $true
    $script:btnStop.Enabled = $false
    $btnMark.Enabled = $false
    try {
        $mode = switch ($script:comboScenario.SelectedIndex) { 6 {'Diagnóstico'} 7 {'Diagnóstico'} 8 {'Diagnóstico'} 9 {'Profundo'} 10 {'Profundo'} default {'Leve'} }
        $serial = Get-SelectedDevice
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        $dir = Join-Path $script:OutputRoot ("LAB_" + $stamp + "_" + (Get-Date -Format fff))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        $scenarioText = if ($script:comboScenario -and $script:comboScenario.SelectedItem) { [string]$script:comboScenario.SelectedItem } else { 'Leve · HOME livre' }
        $script:Capture = [pscustomobject]@{
            Serial = $serial; Dir = $dir; Started = Get-Date; Scenario = $scenarioText; Mode=$mode; Device='Modelo indisponível'
            Streams=(New-Object 'System.Collections.Generic.List[object]')
            Issues=(New-Object 'System.Collections.Generic.List[string]')
            Clock=[Diagnostics.Stopwatch]::new()
        }
        $model = Invoke-AdbText -Serial $serial -Arguments @('shell','getprop','ro.product.model') -TimeoutSeconds 8
        if ($model.ExitCode -ne 0) { throw 'Dispositivo indisponível.' }
        $script:Capture.Device=$model.Text.Trim()
                $connectionType = if ($serial -match ':\d+$') { 'ADB pela rede' } else { 'ADB USB/serial' }
        $meta = @(
            'Fire Home Lab 1.0 RC',
            ('Início: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff K')),
            ('Cenário: ' + $scenarioText),
            ('Dispositivo: dispositivo ADB selecionado #' + (($script:comboDevices.SelectedIndex + 1).ToString())),
            ('Conexão: ' + $connectionType),
            ('Perfil: ' + $mode),
            'Observação: o identificador ADB/IP foi omitido deste relatório.'
        ) -join [Environment]::NewLine
        [System.IO.File]::WriteAllText((Join-Path $dir 'session-info.txt'), $meta)
        Add-UiLog "Coletando estado inicial do Fire Stick ($scenarioText)..."
        Write-TimeSync -Serial $serial -Directory $dir -Label 'session_start'
        Save-LabState $script:Capture 'pre'
        if ($script:comboScenario.SelectedIndex -eq 10) { Start-ProbeCapture -Serial $serial -SessionId $stamp }
        Start-LabMonitoring $script:Capture
        $script:Capture.Clock.Start()
        $script:ElapsedSeconds = 0
        $script:MaxCaptureSeconds = switch ($script:comboDuration.SelectedIndex) {
            1 { 120 }
            2 { 300 }
            3 { 600 }
            default { 1200 }
        }
        $limitText = if ($script:MaxCaptureSeconds -gt 0) { (' / {0:mm\:ss}' -f [TimeSpan]::FromSeconds($script:MaxCaptureSeconds)) } else { ' (manual)' }
        if ($script:lblCaptureTimer) { $script:lblCaptureTimer.Text = ('00:00' + $limitText); $script:lblCaptureTimer.ForeColor = [System.Drawing.Color]::FromArgb(251, 191, 36) }
        if ($script:captureProgress) { $script:captureProgress.Invalidate() }
        if ($script:card) { $script:card.Invalidate() }
        $script:timerCapture.Start()
        $script:btnStart.Enabled = $false
        $script:btnStop.Enabled = $true
        $btnMark.Enabled = $true
        if ($script:comboScenario) { $script:comboScenario.Enabled = $false }
        if ($script:comboDuration) { $script:comboDuration.Enabled = $false }
        Set-Status ('Gravando • '+$mode) 'DarkOrange'
        Add-UiLog 'Captura iniciada. Execute o teste físico e clique em Finalizar ao concluir.'
    } catch {
        $failure = $_.Exception.Message
        if ($script:Capture) {
            $failedCapture = $script:Capture
            Stop-LabStreams $failedCapture
            if ($script:ProbeSessionId) {
                Stop-AndPull-Probe -Serial $failedCapture.Serial -Directory $failedCapture.Dir -SessionId $script:ProbeSessionId
                $script:ProbeSessionId = $null
            }
            $script:Capture = $null
        }
        if ($script:btnStart) { $script:btnStart.Enabled = $true }
        if ($script:btnStop) { $script:btnStop.Enabled = $false }
        Set-LabLock $false
        Add-UiLog $failure 'ERROR'
        Set-Status 'Não foi possível iniciar a captura.' 'Firebrick'
    } finally { $script:Busy = $false }
}

function Build-SessionReport {
    param([string]$Directory)
    $getPath = Join-Path $Directory 'getevent-live.txt'
    $logPath = Join-Path $Directory 'logcat-live.txt'
    $focusPath = Join-Path $Directory 'focus-live.txt'
    $syncPath = Join-Path $Directory 'clock-sync.jsonl'
    $getText = Read-TextShared $getPath
    $logText = Read-TextShared $logPath
    $focusText = Read-TextShared $focusPath
    $getErr = Read-TextShared (Join-Path $Directory 'getevent-stderr.txt')
    $logErr = Read-TextShared (Join-Path $Directory 'logcat-stderr.txt')

    $getLines = @($getText -split "`r?`n" | Where-Object { $_ -match '(?i)KEY_HOME|KEY_HOMEPAGE|KEYCODE_HOME|EV_KEY.*(0066|00ac|HOME)|\bHOME\b' })
    $logLines = @($logText -split "`r?`n" | Where-Object { $_ -match '(?i)KEYCODE_HOME|KEY_HOME|ActivityTaskManager|WindowManager|Displayed |START u\d|ResumedActivity|mCurrentFocus|InputDispatcher|PhoneWindowManager' })
    $bridgeLines = @($logText -split "`r?`n" | Where-Object { $_ -match '(?i)FireHomeBridge|com\.firehome\.manager|ProjectivyBridge|RamGuardian|HomeLaunchPolicy|AlarmTuning|AlarmConfig|\bGuard\b' })
    $amazonHits = @((($logText + "`n" + $focusText) -split "`r?`n") | Where-Object { $_ -match '(?i)com\.amazon\.tv\.launcher|com\.amazon\.firehomestarter' })
    $decodedHome = New-Object System.Collections.Generic.List[string]
    foreach ($line in ($getText -split "`r?`n")) {
        if ($line -match '^\s*\[\s*(?<ts>[0-9.]+)\]\s+(?:\S+:\s*)?EV_KEY\s+(?<code>\S+)\s+(?<value>\S+)') {
            $ts = $matches['ts']; $code = $matches['code']; $value = $matches['value']; $isHome = ($code -match '(?i)KEY_HOME|KEY_HOMEPAGE|^0*66$|^0x0*66$|^0*102$|^0*ac$|^0x0*ac$|^0*172$')
            if ($isHome) {
                $action = switch -Regex ($value) { '^(1|00000001|DOWN)$' { 'DOWN' ; break } '^(0|00000000|UP)$' { 'UP' ; break } '^(2|00000002|REPEAT)$' { 'REPEAT' ; break } default { 'VALOR=' + $value } }
                $decodedHome.Add(($ts + ' | ' + $code + ' | ' + $action + ' | ' + $line))
            }
        }
    }
    $clockOffsetNote = 'clock-sync indisponível'
    if (Test-Path $syncPath) {
        $syncRows = @([System.IO.File]::ReadAllLines($syncPath) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | ForEach-Object { try { $_ | ConvertFrom-Json } catch { $null } } | Where-Object { $_ -ne $null })
        if ($syncRows.Count -gt 0 -and ($syncRows[0].device_proc_uptime -match '^([0-9.]+)')) {
            $upMs = [double]$matches[1] * 1000.0
            $offsetMs = [math]::Round([double]$syncRows[0].host_midpoint_utc_ms - $upMs)
            $clockOffsetNote = "offset estimado host-uptime = $offsetMs ms ($($syncRows.Count) marcador(es))"
        }
    }
    $permissions = if ($getErr -match '(?i)permission denied|access denied|operation not permitted') { 'getevent bloqueado por permissão' } elseif ($getText.Length -gt 0) { 'getevent produziu dados (verificar conteúdo)' } else { 'getevent sem saída detectável' }
    $homeFinding = if ($decodedHome.Count -gt 0) { 'Eventos EV_KEY candidatos a HOME (KEY_HOME/KEY_HOMEPAGE) foram decodificados. Confira home-event-decode.txt e o keylayout para confirmar o significado.' } elseif ($getLines.Count -gt 0) { 'Linhas candidatas HOME foram encontradas, mas não foi possível decodificar uma sequência DOWN/UP com segurança.' } elseif ($permissions -match 'bloqueado') { 'Não foi possível ler os eventos brutos: permissão negada. Isso não prova que o controle não enviou HOME.' } else { 'Nenhuma linha HOME foi reconhecida automaticamente. A captura pode não ter exposto o evento ou o código pode depender do keylayout.' }
    $amazonNote = if ($amazonHits.Count -gt 0) { "Detectadas $($amazonHits.Count) ocorrência(s) de launcher Amazon em logcat/focus-live." } else { 'Nenhuma ocorrência de launcher Amazon detectada em logcat/focus-live.' }
    $scenarioLine = if ($script:Capture -and $script:Capture.Scenario) { $script:Capture.Scenario } else { 'Não especificado' }
    $report = @(
        'FIRE HOME LAB • Consulte PAINEL.html para RAM, CPU e comparação',
        ('Gerado: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')),
        ('Cenário: ' + $scenarioLine),
        '',
        'RESULTADO DA COLETA',
        ('- getevent: ' + $permissions),
        ('- Linhas HOME candidatas em getevent: ' + $getLines.Count),
        ('- Eventos DOWN/UP/REPEAT decodificados (KEY_HOME / KEY_HOMEPAGE): ' + $decodedHome.Count),
        ('- Linhas relevantes em logcat: ' + $logLines.Count),
        ('- Linhas do ProjectivyBridge em logcat: ' + $bridgeLines.Count),
        ('- Alinhamento de relógio: ' + $clockOffsetNote),
        ('- Launcher Amazon (logcat + focus-live): ' + $amazonNote),
        '',
        'INTERPRETAÇÃO INICIAL',
        ('- ' + $homeFinding),
        '- logcat, focus-live e dumpsys ajudam a reconstruir mudanças de atividade/janela, mas não garantem registrar cada evento HOME interno.',
        '- KEYCODE_HOME (Android) é tratado pelo framework e não é entregue normalmente aos aplicativos. O evento bruto do kernel, quando acessível, pode mostrar KEY_HOME (102) ou KEY_HOMEPAGE (172) conforme o mapeamento .kl.',
        '- Ausência de registro não equivale à ausência do pressionamento. Verifique permissões, dispositivo de entrada e keylayout.',
        '',
        'ARQUIVOS DISPONÍVEIS CONFORME O PERFIL',
        '- series-live.txt: memória, contadores de CPU e processos conforme o perfil.',
        '- getevent-live.txt: sequência bruta do subsistema de entrada, se acessível.',
        '- home-event-decode.txt: leitura preliminar de EV_KEY candidatos a HOME/HOMEPAGE; confirme o keylayout.',
        '- focus-live.txt: amostragem periódica de mCurrentFocus/mFocusedApp durante a sessão.',
        '- logcat-live.txt e bridge-events-extract.txt: registros do sistema e do ProjectivyBridge.',
        '- input-dumpsys-pre/post.txt, input-devices-pre/post.txt, input-keylayout-hits-pre/post.txt.',
        '- window-dumpsys-pre/post.txt, activity-dumpsys-pre/post.txt e memory-*.',
        '- probe-internal.jsonl / probe-events.csv: telemetria local do APK, se autorizada e disponível.',
        '- clock-sync.jsonl e event-markers.jsonl: sincronização e anotações manuais.',
        '',
        'IMPORTANTE',
        'Este relatório é diagnóstico preliminar. Não atribui causalidade nem declara que a Amazon apareceu sem evidência temporal suficiente.'
    ) -join [Environment]::NewLine
    [System.IO.File]::WriteAllText((Join-Path $Directory 'RELATORIO.txt'), $report, ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'home-events-extract.txt'), [string[]]$getLines, ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'home-event-decode.txt'), [string[]]$decodedHome.ToArray(), ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'focus-events-extract.txt'), [string[]]$logLines, ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'bridge-events-extract.txt'), [string[]]$bridgeLines, ([System.Text.UTF8Encoding]::new($true)))
}

function Finish-Capture {
    if ($script:Busy -or -not $script:Capture) { return }
    $script:Busy = $true
    $script:btnStop.Enabled = $false
    $btnMark.Enabled = $false
    $script:timerCapture.Stop()
    $capture = $script:Capture
    try {
        Add-UiLog 'Encerrando os fluxos de captura...'
        Stop-LabStreams $capture
        Stop-AndPull-Probe -Serial $capture.Serial -Directory $capture.Dir -SessionId $script:ProbeSessionId
        $script:ProbeSessionId = $null
        Add-UiLog 'Coletando estado final do Fire Stick...'
        Save-LabState $capture 'post'
        Write-LabDashboard $capture
        foreach ($issue in $capture.Issues) { Add-UiLog $issue 'WARN' }
        Write-TimeSync -Serial $capture.Serial -Directory $capture.Dir -Label 'session_end'
        try {
            Build-ProbeSummary -Directory $capture.Dir
            if ((Get-Item (Join-Path $capture.Dir 'logcat-live.txt')).Length -lt 12MB) { Build-SessionReport -Directory $capture.Dir }
            else { Add-UiLog 'Log extenso. Use PAINEL.html e arquivos brutos.' 'WARN' }
        } catch { Add-UiLog ('Resumo auxiliar indisponível: '+$_.Exception.Message) 'WARN' }
        $zipPath = $capture.Dir + '.zip'
        try {
            if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
            [System.IO.Compression.ZipFile]::CreateFromDirectory($capture.Dir, $zipPath)
            Add-UiLog "Relatório concluído: $zipPath" 'SUCCESS'
        } catch { Add-UiLog "Relatório salvo em pasta, mas não foi possível compactar: $($_.Exception.Message)" 'WARN' }
        Set-Status 'Captura finalizada. Relatório disponível em Relatorios.' 'SeaGreen'
        if ($script:LabTest) { return }
        try { Start-Process explorer.exe -ArgumentList ('"' + $capture.Dir + '"') } catch { }
    } catch {
        Add-UiLog ('Falha ao finalizar captura: ' + $_.Exception.Message) 'ERROR'
        Set-Status 'Erro ao finalizar captura.' 'Firebrick'
    } finally {
        $script:Capture = $null
        $script:ElapsedSeconds = 0
        if ($script:lblCaptureTimer) { $script:lblCaptureTimer.Text = 'Pronto'; $script:lblCaptureTimer.ForeColor = [System.Drawing.Color]::FromArgb(56, 189, 248) }
        if ($script:captureProgress) { $script:captureProgress.Invalidate() }
        if ($script:card) { $script:card.Invalidate() }
        $script:btnStart.Enabled = $true
        $script:btnStop.Enabled = $false
        Set-LabLock $false
        $script:Busy = $false
        if ($script:comboScenario) { $script:comboScenario.Enabled = $true }
        if ($script:comboDuration) { $script:comboDuration.Enabled = $true }
    }
}

function Take-StandaloneSnapshot {
    try {
        $serial = Get-SelectedDevice
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        $dir = Join-Path $script:OutputRoot ("SNAPSHOT_" + $stamp)
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        Add-UiLog 'Iniciando diagnóstico pontual (somente leitura)...'
        Save-DeviceSnapshot -Serial $serial -Directory $dir -Suffix 'now'
        $zipPath = $dir + '.zip'
        [System.IO.Compression.ZipFile]::CreateFromDirectory($dir, $zipPath)
        Add-UiLog "Snapshot concluído: $zipPath" 'SUCCESS'
        Start-Process explorer.exe -ArgumentList ('"' + $dir + '"')
    } catch { Add-UiLog $_.Exception.Message 'ERROR' }
}

function Compare-BridgeReferences {
    try {
        $ref = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\Referencias'
        if (-not (Test-Path $ref)) { $ref = Join-Path $script:AppRoot 'Referencias' }
        $zipA = Join-Path $ref 'ProjectivyBridge-2.8.2-revisado.zip'
        $zipB = Join-Path $ref 'ProjectivyBridge-2.9.0.zip'
        if (-not (Test-Path $zipA) -or -not (Test-Path $zipB)) { throw 'Os ZIPs de referência 2.8.2 e 2.9.0 não foram encontrados em Referencias.' }
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        $out = Join-Path $script:OutputRoot ("COMPARACAO_2.8.2_vs_2.9.0_" + $stamp)
        $aDir = Join-Path $out '2.8.2'; $bDir = Join-Path $out '2.9.0'
        New-Item -ItemType Directory -Path $aDir -Force | Out-Null
        New-Item -ItemType Directory -Path $bDir -Force | Out-Null
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zipA, $aDir)
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zipB, $bDir)
        $rootA = $aDir
        $rootB = $bDir
        $nestedA = Get-ChildItem $aDir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'src') } | Select-Object -First 1
        $nestedB = Get-ChildItem $bDir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'src') } | Select-Object -First 1
        if ($nestedA) { $rootA = $nestedA.FullName }
        if ($nestedB) { $rootB = $nestedB.FullName }
        $filesA = @(Get-ChildItem $rootA -Recurse -File)
        $filesB = @(Get-ChildItem $rootB -Recurse -File)
        $mapA = @{}; $mapB = @{}
        foreach ($f in $filesA) { $rel = $f.FullName.Substring($rootA.Length).TrimStart('\'); $mapA[$rel] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
        foreach ($f in $filesB) { $rel = $f.FullName.Substring($rootB.Length).TrimStart('\'); $mapB[$rel] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
        $all = @($mapA.Keys + $mapB.Keys | Sort-Object -Unique)
        $changed = New-Object System.Collections.Generic.List[string]
        foreach ($rel in $all) {
            if (-not $mapA.ContainsKey($rel)) { $changed.Add("ADICIONADO: $rel") }
            elseif (-not $mapB.ContainsKey($rel)) { $changed.Add("REMOVIDO: $rel") }
            elseif ($mapA[$rel] -ne $mapB[$rel]) { $changed.Add("ALTERADO: $rel") }
        }
        $summary = @(
            'COMPARAÇÃO ESTÁTICA DAS REFERÊNCIAS',
            'Base A: ProjectivyBridge 2.8.2 revisado',
            'Base B: ProjectivyBridge 2.9.0',
            ('Arquivos 2.8.2: ' + $filesA.Count),
            ('Arquivos 2.9.0: ' + $filesB.Count),
            ('Arquivos diferentes/adicionados/removidos: ' + $changed.Count),
            '', 'LISTA DE DIFERENÇAS',
            ($changed -join [Environment]::NewLine),
            '', 'NOTAS',
            'Esta comparação usa hashes SHA-256 dos arquivos extraídos. Os diretórios 2.8.2 e 2.9.0 preservam as fontes originais para auditoria.',
            'Para diferenças linha a linha, o Git pode ser usado sobre as cópias extraídas. Nenhum arquivo do Bridge foi alterado.'
        ) -join [Environment]::NewLine
        [System.IO.File]::WriteAllText((Join-Path $out 'COMPARACAO.txt'), $summary, ([System.Text.UTF8Encoding]::new($true)))
        foreach ($name in @('Guard.java','RamGuardian.java','ManagerActivity.java','HomeLaunchPolicy.java','AlarmTuning.java','AlarmConfig.java')) {
            $fa = Get-ChildItem $rootA -Recurse -File -Filter $name | Select-Object -First 1
            $fb = Get-ChildItem $rootB -Recurse -File -Filter $name | Select-Object -First 1
            if ($fa -and $fb) {
                $git = Get-Command git.exe -ErrorAction SilentlyContinue
                if ($git) {
                    $diff = & $git.Source diff --no-index --no-ext-diff -- $fa.FullName $fb.FullName 2>&1
                    [System.IO.File]::WriteAllLines((Join-Path $out ($name + '.diff.txt')), [string[]]$diff, ([System.Text.UTF8Encoding]::new($true)))
                }
            }
        }
        Add-UiLog "Comparação concluída: $out" 'SUCCESS'
        Start-Process explorer.exe -ArgumentList ('"' + $out + '"')
    } catch { Add-UiLog $_.Exception.Message 'ERROR' }
}

# ---------------- UI ----------------
function Set-DoubleBuffered {
    param([System.Windows.Forms.Control]$Control)
    if (-not $Control) { return }
    $prop = $Control.GetType().GetProperty('DoubleBuffered', [System.Reflection.BindingFlags]'Instance,NonPublic')
    if ($prop) { $prop.SetValue($Control, $true, $null) }
}

function New-AppIcon {
    $bmp = New-Object System.Drawing.Bitmap(32, 32)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(14, 20, 29))
    $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(56, 189, 248), 2.2)
    $outerPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(38, 53, 73), 1.5)
    $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(56, 189, 248))
    try {
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.FillRectangle($bgBrush, 1, 1, 30, 30)
        $g.DrawRectangle($outerPen, 1, 1, 29, 29)
        $g.DrawArc($ringPen, 6, 6, 20, 20, 210, 120)
        $g.DrawArc($ringPen, 10, 10, 12, 12, 210, 120)
        $g.FillEllipse($dotBrush, 13, 14, 6, 6)
        $hIcon = $bmp.GetHicon()
        return [System.Drawing.Icon]::FromHandle($hIcon)
    } finally {
        $bgBrush.Dispose()
        $ringPen.Dispose()
        $outerPen.Dispose()
        $dotBrush.Dispose()
        $g.Dispose()
        $bmp.Dispose()
    }
}

function Set-ButtonStyle {
    param(
        [System.Windows.Forms.Button]$Button,
        [System.Drawing.Color]$Back,
        [System.Drawing.Color]$Hover,
        [System.Drawing.Color]$Border
    )
    $Button.FlatStyle = 'Flat'
    $Button.BackColor = $Back
    $Button.ForeColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
    $Button.Cursor = [System.Windows.Forms.Cursors]::Hand
    $Button.UseVisualStyleBackColor = $false
    $Button.FlatAppearance.BorderSize = 1
    $Button.FlatAppearance.BorderColor = $Border
    $Button.FlatAppearance.MouseOverBackColor = $Hover
    $Button.FlatAppearance.MouseDownBackColor = $Hover
}

function Enable-DarkComboBox {
    param(
        [System.Windows.Forms.ComboBox]$Combo,
        [System.Drawing.Color]$BgColor,
        [System.Drawing.Color]$HoverColor
    )
    $Combo.DropDownStyle = 'DropDownList'
    $Combo.FlatStyle = 'Flat'
    $Combo.DrawMode = [System.Windows.Forms.DrawMode]::OwnerDrawFixed
    $Combo.ItemHeight = 22
    $Combo.BackColor = $BgColor
    $Combo.ForeColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
    $Combo.Add_DrawItem({
        param($s, $e)
        $bgNormal = [System.Drawing.Color]::FromArgb(22, 32, 46)
        $bgSel = [System.Drawing.Color]::FromArgb(41, 58, 82)
        $fgNormal = [System.Drawing.Color]::FromArgb(241, 245, 249)
        $isSelected = (($e.State -band [System.Windows.Forms.DrawItemState]::Selected) -eq [System.Windows.Forms.DrawItemState]::Selected)
        $brushBg = New-Object System.Drawing.SolidBrush($(if ($isSelected) { $bgSel } else { $bgNormal }))
        $brushFg = New-Object System.Drawing.SolidBrush($fgNormal)
        $fmt = New-Object System.Drawing.StringFormat
        $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
        $fmt.Trimming = [System.Drawing.StringTrimming]::EllipsisCharacter
        $fmt.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
        try {
            $e.Graphics.FillRectangle($brushBg, $e.Bounds)
            if ($e.Index -ge 0 -and $e.Index -lt $s.Items.Count) {
                $rect = New-Object System.Drawing.RectangleF(($e.Bounds.X + 6), $e.Bounds.Y, [Math]::Max(10, $e.Bounds.Width - 12), $e.Bounds.Height)
                $e.Graphics.DrawString($s.Items[$e.Index].ToString(), $e.Font, $brushFg, $rect, $fmt)
            }
        } finally {
            $brushBg.Dispose()
            $brushFg.Dispose()
            $fmt.Dispose()
        }
    })
}

function Update-ProbeBadge {
    try {
        $s = Get-SelectedDevice
        if (Test-ProbeInstalled $s) {
            $script:lblProbeState.Text = 'Sonda: instalada'
            $script:lblProbeState.ForeColor = [System.Drawing.Color]::FromArgb(74, 222, 128)
        } else {
            $script:lblProbeState.Text = 'Sonda: não instalada'
            $script:lblProbeState.ForeColor = [System.Drawing.Color]::FromArgb(251, 191, 36)
        }
    } catch {
        $script:lblProbeState.Text = 'Sonda: —'
        $script:lblProbeState.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
    }
}

$bgCanvas = [System.Drawing.Color]::FromArgb(14, 20, 29)
$bgSurface = [System.Drawing.Color]::FromArgb(22, 32, 46)
$bgLog = [System.Drawing.Color]::FromArgb(11, 16, 24)
$borderSubtle = [System.Drawing.Color]::FromArgb(38, 53, 73)
$btnBase = [System.Drawing.Color]::FromArgb(30, 43, 61)
$btnHover = [System.Drawing.Color]::FromArgb(41, 58, 82)
$accentBlue = [System.Drawing.Color]::FromArgb(56, 189, 248)
$textMuted = [System.Drawing.Color]::FromArgb(148, 163, 184)

$script:AppIcon = New-AppIcon

$form = New-Object System.Windows.Forms.Form
$script:form = $form
$form.Text = 'ProjectivyBridge Lab'
$form.Icon = $script:AppIcon
$form.StartPosition = 'CenterScreen'
$form.ClientSize = New-Object System.Drawing.Size(1120, 740)
$form.MinimumSize = New-Object System.Drawing.Size(1000, 680)
$form.BackColor = $bgCanvas
$form.ForeColor = [System.Drawing.Color]::FromArgb(230, 236, 244)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
Set-DoubleBuffered $form

# Header (Dock Top)
$header = New-Object System.Windows.Forms.Panel
$header.Dock = 'Top'
$header.Height = 76
$header.BackColor = $bgSurface
Set-DoubleBuffered $header
$header.Add_SizeChanged({ param($s, $e) $s.Invalidate() })
$header.Add_Paint({
    param($s, $e)
    $g = $e.Graphics
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $linePen = New-Object System.Drawing.Pen($borderSubtle, 1)
    $badgeBg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(14, 20, 29))
    $badgeBorder = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(56, 189, 248), 1.5)
    $arcPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(56, 189, 248), 2)
    $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(56, 189, 248))
    try {
        $g.DrawLine($linePen, 0, $s.Height - 1, $s.Width, $s.Height - 1)
        $g.FillRectangle($badgeBg, 22, 18, 40, 40)
        $g.DrawRectangle($badgeBorder, 22, 18, 40, 40)
        $g.DrawArc($arcPen, 29, 25, 26, 26, 210, 120)
        $g.DrawArc($arcPen, 34, 30, 16, 16, 210, 120)
        $g.FillEllipse($dotBrush, 39, 36, 6, 6)
    } finally {
        $linePen.Dispose()
        $badgeBg.Dispose()
        $badgeBorder.Dispose()
        $arcPen.Dispose()
        $dotBrush.Dispose()
    }
})

$title = New-Object System.Windows.Forms.Label
$title.Text = 'ProjectivyBridge Lab'
$title.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 15.5, [System.Drawing.FontStyle]::Bold)
$title.ForeColor = [System.Drawing.Color]::White
$title.Location = New-Object System.Drawing.Point(74, 15)
$title.Size = New-Object System.Drawing.Size(420, 28)

$subtitle = New-Object System.Windows.Forms.Label
$subtitle.Text = 'Fire TV  •  HOME, memória e desempenho  •  Sonda opcional'
$subtitle.ForeColor = $textMuted
$subtitle.Location = New-Object System.Drawing.Point(75, 44)
$subtitle.Size = New-Object System.Drawing.Size(520, 20)

$version = New-Object System.Windows.Forms.Label
$version.Text = 'v1.0 RC'
$version.ForeColor = $accentBlue
$version.Font = New-Object System.Drawing.Font('Consolas', 10.5, [System.Drawing.FontStyle]::Bold)
$version.Dock = 'Right'
$version.Width = 96
$version.Padding = New-Object System.Windows.Forms.Padding(0, 0, 22, 0)
$version.TextAlign = 'MiddleRight'

$header.Controls.AddRange(@($version, $title, $subtitle))

# Footer (Dock Bottom)
$footerPanel = New-Object System.Windows.Forms.Panel
$footerPanel.Dock = 'Bottom'
$footerPanel.Height = 30
$footerPanel.Padding = New-Object System.Windows.Forms.Padding(22, 0, 22, 8)
$footerPanel.BackColor = $bgCanvas

$footerLeft = New-Object System.Windows.Forms.Label
$footerLeft.Text = 'Saída: %LOCALAPPDATA%\ProjectivyBridgeLab\Relatorios'
$footerLeft.Dock = 'Left'
$footerLeft.Width = 560
$footerLeft.ForeColor = [System.Drawing.Color]::FromArgb(132, 149, 170)
$footerLeft.TextAlign = 'MiddleLeft'

$footerRight = New-Object System.Windows.Forms.Label
$footerRight.Text = 'Passivo · Sem root · Sem alteração do sistema'
$footerRight.Dock = 'Right'
$footerRight.Width = 340
$footerRight.ForeColor = [System.Drawing.Color]::FromArgb(100, 116, 139)
$footerRight.TextAlign = 'MiddleRight'
$footerPanel.Controls.AddRange(@($footerRight, $footerLeft))

# Main layout table (Dock Fill)
$main = New-Object System.Windows.Forms.TableLayoutPanel
$main.Dock = 'Fill'
$main.Padding = New-Object System.Windows.Forms.Padding(22, 14, 22, 8)
$main.ColumnCount = 1
$main.RowCount = 5
[void]$main.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::Percent, 100)))
[void]$main.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 62)))   # Row 0: Device bar
[void]$main.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 194)))  # Row 1: Capture card
[void]$main.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 44)))   # Row 2: Actions + Status
[void]$main.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 32)))   # Row 3: Log header
[void]$main.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Percent, 100)))   # Row 4: Log body
Set-DoubleBuffered $main

# Row 0: Device & ADB Controls
$devSection = New-Object System.Windows.Forms.TableLayoutPanel
$devSection.Dock = 'Fill'
$devSection.Margin = New-Object System.Windows.Forms.Padding(0)
$devSection.ColumnCount = 1
$devSection.RowCount = 2
[void]$devSection.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::Percent, 100)))
[void]$devSection.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 22)))
[void]$devSection.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 36)))

$devLabelsRow = New-Object System.Windows.Forms.Panel
$devLabelsRow.Dock = 'Fill'
$devLabelsRow.Margin = New-Object System.Windows.Forms.Padding(0)
$lblDevice = New-Object System.Windows.Forms.Label
$lblDevice.Text = 'Dispositivo ADB'
$lblDevice.Location = New-Object System.Drawing.Point(0, 1)
$lblDevice.Size = New-Object System.Drawing.Size(130, 18)
$lblDevice.ForeColor = $textMuted
$script:lblProbeState = New-Object System.Windows.Forms.Label
$script:lblProbeState.Text = 'Sonda: —'
$script:lblProbeState.Location = New-Object System.Drawing.Point(138, 1)
$script:lblProbeState.Size = New-Object System.Drawing.Size(340, 18)
$script:lblProbeState.ForeColor = $accentBlue
$devLabelsRow.Controls.AddRange(@($lblDevice, $script:lblProbeState))

$devControlsRow = New-Object System.Windows.Forms.TableLayoutPanel
$devControlsRow.Dock = 'Fill'
$devControlsRow.Margin = New-Object System.Windows.Forms.Padding(0)
$devControlsRow.ColumnCount = 6
$devControlsRow.RowCount = 1
[void]$devControlsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::Percent, 100)))
[void]$devControlsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::AutoSize)))
[void]$devControlsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::AutoSize)))
[void]$devControlsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::AutoSize)))
[void]$devControlsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::AutoSize)))
[void]$devControlsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::AutoSize)))
[void]$devControlsRow.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Percent, 100)))

$comboWrap = New-Object System.Windows.Forms.Panel
$comboWrap.Dock = 'Fill'
$comboWrap.Margin = New-Object System.Windows.Forms.Padding(0, 2, 8, 2)
$comboWrap.Padding = New-Object System.Windows.Forms.Padding(1)
$comboWrap.BackColor = $borderSubtle
Set-DoubleBuffered $comboWrap

$script:comboDevices = New-Object System.Windows.Forms.ComboBox
$script:comboDevices.Dock = 'Fill'
$script:comboDevices.Font = New-Object System.Drawing.Font('Consolas', 9.5)
Enable-DarkComboBox $script:comboDevices $bgSurface $btnHover
$comboWrap.Controls.Add($script:comboDevices)

$btnRefresh = New-Object System.Windows.Forms.Button; $btnRefresh.Text = 'Atualizar'; $btnRefresh.Size = New-Object System.Drawing.Size(92, 32); $btnRefresh.Margin = New-Object System.Windows.Forms.Padding(0, 1, 6, 1); Set-ButtonStyle $btnRefresh $btnBase $btnHover $borderSubtle
$btnConnect = New-Object System.Windows.Forms.Button; $btnConnect.Text = 'Conectar IP'; $btnConnect.Size = New-Object System.Drawing.Size(100, 32); $btnConnect.Margin = New-Object System.Windows.Forms.Padding(0, 1, 6, 1); Set-ButtonStyle $btnConnect $btnBase $btnHover $borderSubtle
$btnLocate = New-Object System.Windows.Forms.Button; $btnLocate.Text = 'Localizar ADB'; $btnLocate.Size = New-Object System.Drawing.Size(108, 32); $btnLocate.Margin = New-Object System.Windows.Forms.Padding(0, 1, 6, 1); Set-ButtonStyle $btnLocate $btnBase $btnHover $borderSubtle
$btnDownload = New-Object System.Windows.Forms.Button; $btnDownload.Text = 'Baixar ADB'; $btnDownload.Size = New-Object System.Drawing.Size(100, 32); $btnDownload.Margin = New-Object System.Windows.Forms.Padding(0, 1, 6, 1); Set-ButtonStyle $btnDownload $btnBase $btnHover $borderSubtle
$btnOpenReports = New-Object System.Windows.Forms.Button; $btnOpenReports.Text = 'Relatórios'; $btnOpenReports.Size = New-Object System.Drawing.Size(96, 32); $btnOpenReports.Margin = New-Object System.Windows.Forms.Padding(0, 1, 0, 1); Set-ButtonStyle $btnOpenReports $btnBase $btnHover $borderSubtle

$devControlsRow.Controls.Add($comboWrap, 0, 0)
$devControlsRow.Controls.Add($btnRefresh, 1, 0)
$devControlsRow.Controls.Add($btnConnect, 2, 0)
$devControlsRow.Controls.Add($btnLocate, 3, 0)
$devControlsRow.Controls.Add($btnDownload, 4, 0)
$devControlsRow.Controls.Add($btnOpenReports, 5, 0)

$devSection.Controls.Add($devLabelsRow, 0, 0)
$devSection.Controls.Add($devControlsRow, 0, 1)

# Row 1: Captura HOME Card (DoubleBuffered + SizeChanged Invalidate = zero resize artifacts)
$script:card = New-Object System.Windows.Forms.Panel
$script:card.Dock = 'Fill'
$script:card.Margin = New-Object System.Windows.Forms.Padding(0, 8, 0, 8)
$script:card.Padding = New-Object System.Windows.Forms.Padding(18, 14, 18, 14)
$script:card.BackColor = $bgSurface
Set-DoubleBuffered $script:card
$script:card.Add_SizeChanged({ param($s, $e) $s.Invalidate() })
$script:card.Add_Paint({
    param($s, $e)
    $borderPen = New-Object System.Drawing.Pen($borderSubtle, 1)
    $stripeColor = if ($script:Capture) { [System.Drawing.Color]::FromArgb(251, 191, 36) } else { [System.Drawing.Color]::FromArgb(56, 189, 248) }
    $stripeBrush = New-Object System.Drawing.SolidBrush($stripeColor)
    try {
        $e.Graphics.DrawRectangle($borderPen, 0, 0, $s.Width - 1, $s.Height - 1)
        $e.Graphics.FillRectangle($stripeBrush, 0, 0, 4, $s.Height)
    } finally {
        $borderPen.Dispose()
        $stripeBrush.Dispose()
    }
})

$cardGrid = New-Object System.Windows.Forms.TableLayoutPanel
$cardGrid.Dock = 'Fill'
$cardGrid.ColumnCount = 2
$cardGrid.RowCount = 2
[void]$cardGrid.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::Percent, 100)))
[void]$cardGrid.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::Absolute, 376)))
[void]$cardGrid.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Percent, 100)))
[void]$cardGrid.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 48)))
Set-DoubleBuffered $cardGrid

$cardInfoPanel = New-Object System.Windows.Forms.Panel
$cardInfoPanel.Dock = 'Fill'
$cardInfoPanel.Padding = New-Object System.Windows.Forms.Padding(0, 0, 12, 0)

$cardText = New-Object System.Windows.Forms.Label
$cardText.Text = 'HOME leve por padrão. Para medir apps, escolha RAM. Logs podem conter dados pessoais.'
$cardText.Dock = 'Fill'
$cardText.Padding = New-Object System.Windows.Forms.Padding(0, 4, 0, 0)
$cardText.ForeColor = [System.Drawing.Color]::FromArgb(183, 198, 216)

$cardTitle = New-Object System.Windows.Forms.Label
$cardTitle.Text = 'F7 marca o instante   •   F8 salva a tela'
$cardTitle.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 12, [System.Drawing.FontStyle]::Bold)
$cardTitle.ForeColor = [System.Drawing.Color]::White
$cardTitle.Dock = 'Top'
$cardTitle.Height = 26

$cardInfoPanel.Controls.Add($cardText)
$cardInfoPanel.Controls.Add($cardTitle)

$scenarioPanel = New-Object System.Windows.Forms.Panel
$scenarioPanel.Dock = 'Fill'
$lblScenario = New-Object System.Windows.Forms.Label
$lblScenario.Text = 'Perfil e cenário  /  Duração'
$lblScenario.Location = New-Object System.Drawing.Point(8, 2)
$lblScenario.Size = New-Object System.Drawing.Size(220, 18)
$lblScenario.ForeColor = $textMuted

$scenarioWrap = New-Object System.Windows.Forms.Panel
$scenarioWrap.Location = New-Object System.Drawing.Point(8, 24)
$scenarioWrap.Size = New-Object System.Drawing.Size(214, 28)
$scenarioWrap.Padding = New-Object System.Windows.Forms.Padding(1)
$scenarioWrap.BackColor = $borderSubtle

$script:comboScenario = New-Object System.Windows.Forms.ComboBox
$script:comboScenario.Dock = 'Fill'
$script:comboScenario.Font = New-Object System.Drawing.Font('Segoe UI', 9.0)
Enable-DarkComboBox $script:comboScenario $bgSurface $btnHover
[void]$script:comboScenario.Items.AddRange(@(
    'Leve · HOME livre',
    '1 · HOME 1x (em outro app)',
    '2 · HOME 2x rápido',
    '3 · HOME já no Projectivy',
    '4 · HOME pós-repouso',
    '5 · HOME ao abrir/fechar app',
    'RAM · Todos os apps',
    'RAM · SmartTube',
    'RAM · Serviços Amazon',
    'Profundo · Sem sonda',
    'Profundo · Com sonda'
))
$script:comboScenario.SelectedIndex = 0
$scenarioWrap.Controls.Add($script:comboScenario)

$durationWrap = New-Object System.Windows.Forms.Panel
$durationWrap.Location = New-Object System.Drawing.Point(228, 24)
$durationWrap.Size = New-Object System.Drawing.Size(124, 28)
$durationWrap.Padding = New-Object System.Windows.Forms.Padding(1)
$durationWrap.BackColor = $borderSubtle

$script:comboDuration = New-Object System.Windows.Forms.ComboBox
$script:comboDuration.Dock = 'Fill'
$script:comboDuration.Font = New-Object System.Drawing.Font('Segoe UI', 9.0)
Enable-DarkComboBox $script:comboDuration $bgSurface $btnHover
[void]$script:comboDuration.Items.AddRange(@('20 min', '2 min', '5 min', '10 min'))
$script:comboDuration.SelectedIndex = 1
$durationWrap.Controls.Add($script:comboDuration)

$scenarioPanel.Controls.AddRange(@($lblScenario, $scenarioWrap, $durationWrap))

$timerPanel = New-Object System.Windows.Forms.Panel
$timerPanel.Dock = 'Fill'
$script:lblCaptureTimer = New-Object System.Windows.Forms.Label
$script:lblCaptureTimer.Text = 'Pronto'
$script:lblCaptureTimer.Font = New-Object System.Drawing.Font('Consolas', 13, [System.Drawing.FontStyle]::Bold)
$script:lblCaptureTimer.Location = New-Object System.Drawing.Point(0, 6)
$script:lblCaptureTimer.Size = New-Object System.Drawing.Size(172, 26)
$script:lblCaptureTimer.ForeColor = $accentBlue

$script:captureProgress = New-Object System.Windows.Forms.Panel
$script:captureProgress.Location = New-Object System.Drawing.Point(180, 16)
$script:captureProgress.Size = New-Object System.Drawing.Size(408, 8)
$script:captureProgress.Anchor = 'Left,Right'
$script:captureProgress.BackColor = $bgLog
Set-DoubleBuffered $script:captureProgress
$script:captureProgress.Add_SizeChanged({ param($s, $e) $s.Invalidate() })
$script:captureProgress.Add_Paint({
    param($s, $e)
    $borderPen = New-Object System.Drawing.Pen($borderSubtle, 1)
    $fillColor = if ($script:Capture) { [System.Drawing.Color]::FromArgb(251, 191, 36) } else { [System.Drawing.Color]::FromArgb(56, 189, 248) }
    $fillBrush = New-Object System.Drawing.SolidBrush($fillColor)
    try {
        $ratio = if ($script:MaxCaptureSeconds -gt 0) { [Math]::Min(1.0, [double]$script:ElapsedSeconds / [double]$script:MaxCaptureSeconds) } else { 0.0 }
        $fillW = [int][Math]::Round($s.Width * $ratio)
        if ($fillW -gt 0) { $e.Graphics.FillRectangle($fillBrush, 0, 0, $fillW, $s.Height) }
        $e.Graphics.DrawRectangle($borderPen, 0, 0, $s.Width - 1, $s.Height - 1)
    } finally {
        $borderPen.Dispose()
        $fillBrush.Dispose()
    }
})
$timerPanel.Controls.AddRange(@($script:lblCaptureTimer, $script:captureProgress))

$captureButtonsPanel = New-Object System.Windows.Forms.FlowLayoutPanel
$captureButtonsPanel.Dock = 'Fill'
$captureButtonsPanel.FlowDirection = 'RightToLeft'
$captureButtonsPanel.WrapContents = $false
$captureButtonsPanel.Padding = New-Object System.Windows.Forms.Padding(0, 4, 0, 0)

$script:btnStop = New-Object System.Windows.Forms.Button
$script:btnStop.Text = 'Finalizar e gerar relatório'
$script:btnStop.Size = New-Object System.Drawing.Size(188, 38)
$script:btnStop.Enabled = $false
$script:btnStop.Margin = New-Object System.Windows.Forms.Padding(8, 0, 0, 0)
Set-ButtonStyle $script:btnStop ([System.Drawing.Color]::FromArgb(158, 63, 63)) ([System.Drawing.Color]::FromArgb(185, 75, 75)) ([System.Drawing.Color]::FromArgb(205, 92, 92))

$script:btnStart = New-Object System.Windows.Forms.Button
$script:btnStart.Text = 'Iniciar sessão'
$script:btnStart.Size = New-Object System.Drawing.Size(142, 38)
$script:btnStart.Margin = New-Object System.Windows.Forms.Padding(0)
Set-ButtonStyle $script:btnStart ([System.Drawing.Color]::FromArgb(31, 130, 99)) ([System.Drawing.Color]::FromArgb(38, 155, 118)) ([System.Drawing.Color]::FromArgb(52, 180, 138))

$captureButtonsPanel.Controls.Add($script:btnStop)
$captureButtonsPanel.Controls.Add($script:btnStart)

$cardGrid.Controls.Add($cardInfoPanel, 0, 0)
$cardGrid.Controls.Add($scenarioPanel, 1, 0)
$cardGrid.Controls.Add($timerPanel, 0, 1)
$cardGrid.Controls.Add($captureButtonsPanel, 1, 1)
$script:card.Controls.Add($cardGrid)

# Row 2: Actions Toolbar + Status
$actionsRow = New-Object System.Windows.Forms.TableLayoutPanel
$actionsRow.Dock = 'Fill'
$actionsRow.Margin = New-Object System.Windows.Forms.Padding(0, 2, 0, 2)
$actionsRow.ColumnCount = 2
$actionsRow.RowCount = 1
[void]$actionsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::AutoSize)))
[void]$actionsRow.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle([System.Windows.Forms.SizeType]::Percent, 100)))
[void]$actionsRow.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Percent, 100)))

$actionsFlow = New-Object System.Windows.Forms.FlowLayoutPanel
$actionsFlow.AutoSize = $true
$actionsFlow.WrapContents = $false
$actionsFlow.Margin = New-Object System.Windows.Forms.Padding(0)

$btnSnapshot = New-Object System.Windows.Forms.Button; $btnSnapshot.Text = 'Snapshot'; $btnSnapshot.Size = New-Object System.Drawing.Size(100, 34); $btnSnapshot.Margin = New-Object System.Windows.Forms.Padding(0, 2, 6, 2); Set-ButtonStyle $btnSnapshot $btnBase $btnHover $borderSubtle
$btnCompare = New-Object System.Windows.Forms.Button; $btnCompare.Text = 'Comparar 2.8.2 × 2.9.0'; $btnCompare.Size = New-Object System.Drawing.Size(168, 34); $btnCompare.Margin = New-Object System.Windows.Forms.Padding(0, 2, 6, 2); Set-ButtonStyle $btnCompare $btnBase $btnHover $borderSubtle
$btnInstallProbe = New-Object System.Windows.Forms.Button; $btnInstallProbe.Text = 'Instalar Sonda APK'; $btnInstallProbe.Size = New-Object System.Drawing.Size(142, 34); $btnInstallProbe.Margin = New-Object System.Windows.Forms.Padding(0, 2, 6, 2); Set-ButtonStyle $btnInstallProbe ([System.Drawing.Color]::FromArgb(31, 105, 120)) ([System.Drawing.Color]::FromArgb(40, 126, 144)) ([System.Drawing.Color]::FromArgb(56, 154, 174))
$btnOpenProbe = New-Object System.Windows.Forms.Button; $btnOpenProbe.Text = 'Abrir Sonda'; $btnOpenProbe.Size = New-Object System.Drawing.Size(104, 34); $btnOpenProbe.Margin = New-Object System.Windows.Forms.Padding(0, 2, 6, 2); Set-ButtonStyle $btnOpenProbe ([System.Drawing.Color]::FromArgb(31, 105, 120)) ([System.Drawing.Color]::FromArgb(40, 126, 144)) ([System.Drawing.Color]::FromArgb(56, 154, 174))
$btnMark = New-Object System.Windows.Forms.Button; $btnMark.Text = 'Marcar evento'; $btnMark.Size = New-Object System.Drawing.Size(116, 34); $btnMark.Margin = New-Object System.Windows.Forms.Padding(0, 2, 6, 2); Set-ButtonStyle $btnMark ([System.Drawing.Color]::FromArgb(95, 74, 132)) ([System.Drawing.Color]::FromArgb(115, 91, 158)) ([System.Drawing.Color]::FromArgb(139, 112, 186))
$actionsFlow.Controls.AddRange(@($btnSnapshot, $btnCompare, $btnInstallProbe, $btnOpenProbe, $btnMark))

$script:lblStatus = New-Object System.Windows.Forms.Label
$script:lblStatus.Text = 'Verificando ADB...'
$script:lblStatus.Dock = 'Fill'
$script:lblStatus.AutoEllipsis = $true
$script:lblStatus.TextAlign = 'MiddleRight'
$script:lblStatus.ForeColor = $accentBlue

$actionsRow.Controls.Add($actionsFlow, 0, 0)
$actionsRow.Controls.Add($script:lblStatus, 1, 0)

# Row 3: Log Header
$logHeader = New-Object System.Windows.Forms.Panel
$logHeader.Dock = 'Fill'
$logHeader.Margin = New-Object System.Windows.Forms.Padding(0, 4, 0, 0)

$logLabel = New-Object System.Windows.Forms.Label
$logLabel.Text = 'Atividade do laboratório'
$logLabel.Dock = 'Left'
$logLabel.Width = 240
$logLabel.TextAlign = 'BottomLeft'
$logLabel.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10, [System.Drawing.FontStyle]::Bold)

$logTools = New-Object System.Windows.Forms.FlowLayoutPanel
$logTools.Dock = 'Right'
$logTools.Width = 200
$logTools.FlowDirection = 'RightToLeft'
$logTools.WrapContents = $false

$btnClearLog = New-Object System.Windows.Forms.Button; $btnClearLog.Text = 'Limpar log'; $btnClearLog.Size = New-Object System.Drawing.Size(92, 26); $btnClearLog.Margin = New-Object System.Windows.Forms.Padding(6, 0, 0, 0); Set-ButtonStyle $btnClearLog $btnBase $btnHover $borderSubtle
$btnCopyLog = New-Object System.Windows.Forms.Button; $btnCopyLog.Text = 'Copiar log'; $btnCopyLog.Size = New-Object System.Drawing.Size(92, 26); $btnCopyLog.Margin = New-Object System.Windows.Forms.Padding(0); Set-ButtonStyle $btnCopyLog $btnBase $btnHover $borderSubtle
$logTools.Controls.Add($btnClearLog)
$logTools.Controls.Add($btnCopyLog)
$logHeader.Controls.AddRange(@($logTools, $logLabel))

# Row 4: Log Container (1px dark border panel around borderless RichTextBox)
$logWrap = New-Object System.Windows.Forms.Panel
$logWrap.Dock = 'Fill'
$logWrap.Margin = New-Object System.Windows.Forms.Padding(0, 4, 0, 2)
$logWrap.Padding = New-Object System.Windows.Forms.Padding(1)
$logWrap.BackColor = $borderSubtle
Set-DoubleBuffered $logWrap

$logInner = New-Object System.Windows.Forms.Panel
$logInner.Dock = 'Fill'
$logInner.Padding = New-Object System.Windows.Forms.Padding(8, 6, 8, 6)
$logInner.BackColor = $bgLog

$script:txtLog = New-Object System.Windows.Forms.RichTextBox
$script:txtLog.Dock = 'Fill'
$script:txtLog.ReadOnly = $true
$script:txtLog.BorderStyle = 'None'
$script:txtLog.BackColor = $bgLog
$script:txtLog.ForeColor = [System.Drawing.Color]::FromArgb(206, 221, 238)
$script:txtLog.Font = New-Object System.Drawing.Font('Consolas', 9.5)
$logInner.Controls.Add($script:txtLog)
$logWrap.Controls.Add($logInner)

$main.Controls.Add($devSection, 0, 0)
$main.Controls.Add($script:card, 0, 1)
$main.Controls.Add($actionsRow, 0, 2)
$main.Controls.Add($logHeader, 0, 3)
$main.Controls.Add($logWrap, 0, 4)

$form.Controls.Add($main)
$form.Controls.Add($footerPanel)
$form.Controls.Add($header)

$script:timerCapture = New-Object System.Windows.Forms.Timer
$script:timerCapture.Interval = 1000
$script:timerCapture.Add_Tick({
    try {
        if ($script:Busy -or -not $script:Capture) { return }
        $script:ElapsedSeconds = [int][Math]::Floor($script:Capture.Clock.Elapsed.TotalSeconds)
        foreach ($stream in $script:Capture.Streams) {
            if ($stream.Name -in @('series','logcat') -and ($stream.Process.HasExited -or $stream.File.Length -gt 64MB)) {
                Add-UiLog "Fluxo $($stream.Name) interrompido ou limite de 64 MiB atingido. Salvando coleta parcial." 'WARN'
                $script:Capture.Issues.Add('Sessão parcial.')
                Finish-Capture
                return
            }
        }
        $limitText = if ($script:MaxCaptureSeconds -gt 0) { (' / {0:mm\:ss}' -f [TimeSpan]::FromSeconds($script:MaxCaptureSeconds)) } else { ' (manual)' }
        $script:lblCaptureTimer.Text = ('{0:mm\:ss}{1}' -f [TimeSpan]::FromSeconds($script:ElapsedSeconds), $limitText)
        if ($script:captureProgress) { $script:captureProgress.Invalidate() }
        if ($script:MaxCaptureSeconds -gt 0 -and $script:ElapsedSeconds -ge $script:MaxCaptureSeconds) {
            Add-UiLog "Limite de $($script:MaxCaptureSeconds)s alcançado; encerrando sessão." 'WARN'
            Finish-Capture
        }
    } catch {
        Add-UiLog ('Erro no cronômetro: ' + $_.Exception.Message) 'WARN'
    }
})

$script:comboDevices.Add_SelectedIndexChanged({ Update-ProbeBadge })
$btnRefresh.Add_Click({
    Refresh-AdbDevices
    Update-ProbeBadge
})
$btnConnect.Add_Click({ Connect-WifiDevice })
$btnLocate.Add_Click({ Locate-Adb })
$btnDownload.Add_Click({ Download-Adb })
$btnOpenReports.Add_Click({ try { Start-Process explorer.exe -ArgumentList ('"' + $script:OutputRoot + '"') } catch { } })
$btnClearLog.Add_Click({ $script:txtLog.Clear() })
$btnCopyLog.Add_Click({
    try {
        if ($script:txtLog.TextLength -gt 0) {
            [System.Windows.Forms.Clipboard]::SetText($script:txtLog.Text)
            Set-Status 'Log copiado para a área de transferência.' 'SteelBlue'
        }
    } catch { }
})
$script:btnStart.Add_Click({ Start-Capture })
$script:btnStop.Add_Click({ Finish-Capture })
$btnSnapshot.Add_Click({ Take-StandaloneSnapshot })
$btnCompare.Add_Click({ Compare-BridgeReferences })
$btnInstallProbe.Add_Click({ Install-Probe; Update-ProbeBadge })
$btnOpenProbe.Add_Click({ Open-Probe })
$btnMark.Add_Click({ Add-EventMarker })
$form.KeyPreview = $true
$form.Add_KeyDown({
    param($sender,$e)
    if ($e.KeyCode -eq 'F8') { $e.SuppressKeyPress = $true; Save-LabScreen }
    if ($e.KeyCode -eq 'F7' -and $script:Capture -and -not $script:Busy) {
        $e.SuppressKeyPress = $true
        Add-EventMarker -QuickLabel 'Referência F7'
    }
})
$form.Add_FormClosing({ param($sender,$e) if ($script:Busy) { $e.Cancel=$true; return }; if ($script:Capture) { Finish-Capture } })
Set-LabLock $false
$script:comboScenario.Add_SelectedIndexChanged({
    $cardText.Text = switch ($script:comboScenario.SelectedIndex) {
        10 { 'Inicia a sonda instalada. Inclui foco, processos, serviços e logs amplos. Revise o ZIP antes de compartilhar.' }
        9 { 'Coleta ampla sem iniciar a sonda. Maior impacto. Use em sessões curtas e revise o ZIP.' }
        { $_ -in 6,7,8 } { 'Todos os processos visíveis a cada 10 s. PSS e CPU por processo nas extremidades. Não limpa a RAM.' }
        default { 'Pressione HOME no controle físico. Sem sonda ou consulta repetida de foco. Não digite senhas durante a captura.' }
    }
})
$form.Add_Shown({
    $script:AdbPath = Find-Adb
    if ($script:AdbPath) { Add-UiLog "ADB encontrado: $script:AdbPath" } else { Add-UiLog 'ADB não localizado. Use Baixar ADB ou Localizar ADB.' 'WARN' }
    Refresh-AdbDevices
    Update-ProbeBadge
})

if (-not $script:LabTest) { [void]$form.ShowDialog() }

