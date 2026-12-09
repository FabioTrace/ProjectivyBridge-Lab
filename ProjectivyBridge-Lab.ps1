# ProjectivyBridge Lab 0.2.7
# Windows PowerShell 5.1+ | Read-only ADB diagnostics. No root, no settings changes.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

# O PS2EXE fornece $ScriptRoot; na execução normal, usamos $PSScriptRoot.
$script:AppRoot = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($script:AppRoot)) { $script:AppRoot = $ScriptRoot }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem

$script:AdbPath = $null
$script:SelectedSerial = $null
$script:Capture = $null
$script:ElapsedSeconds = 0
$script:MaxCaptureSeconds = 120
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
        $script:txtLog.AppendText($line + [Environment]::NewLine)
        $script:txtLog.SelectionStart = $script:txtLog.TextLength
        $script:txtLog.ScrollToCaret()
    }
}

function Set-Status {
    param([string]$Text, [string]$Color = 'SteelBlue')
    if ($script:lblStatus -and -not $script:lblStatus.IsDisposed) {
        $script:lblStatus.Text = $Text
        $script:lblStatus.ForeColor = [System.Drawing.Color]::FromName($Color)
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
    if (-not $p.WaitForExit($TimeoutSeconds * 1000)) {
        try { $p.Kill() } catch { }
        throw "ADB excedeu o limite de $TimeoutSeconds segundos: $($Arguments -join ' ')"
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
    $f.Text = $Title; $f.Size = New-Object System.Drawing.Size(440,160)
    $f.StartPosition = 'CenterParent'; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false
    $l = New-Object System.Windows.Forms.Label; $l.Text = $Prompt; $l.Location = New-Object System.Drawing.Point(14,14); $l.Size = New-Object System.Drawing.Size(400,24)
    $t = New-Object System.Windows.Forms.TextBox; $t.Text = $DefaultValue; $t.Location = New-Object System.Drawing.Point(14,43); $t.Size = New-Object System.Drawing.Size(395,24)
    $ok = New-Object System.Windows.Forms.Button; $ok.Text = 'Conectar'; $ok.Location = New-Object System.Drawing.Point(242,78); $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $cancel = New-Object System.Windows.Forms.Button; $cancel.Text = 'Cancelar'; $cancel.Location = New-Object System.Drawing.Point(326,78); $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $f.Controls.AddRange(@($l,$t,$ok,$cancel)); $f.AcceptButton = $ok; $f.CancelButton = $cancel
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
        @{ Name = 'device-properties'; Args = @('shell','sh','-c','for p in ro.product.model ro.product.brand ro.build.version.release ro.build.version.sdk ro.build.display.id ro.build.version.incremental ro.build.fingerprint; do echo "$p=$(getprop $p)"; done') },
        @{ Name = 'input-dumpsys'; Args = @('shell','dumpsys','input') },
        @{ Name = 'input-devices'; Args = @('shell','cat','/proc/bus/input/devices') },
        @{ Name = 'input-permissions'; Args = @('shell','sh','-c','ls -ld /dev/input 2>&1; ls -l /dev/input 2>&1') },
        @{ Name = 'shell-identity'; Args = @('shell','id') },
        @{ Name = 'input-getevent-capabilities'; Args = @('shell','getevent','-lp') },
        @{ Name = 'input-keylayout-hits'; Args = @('shell','sh','-c','grep -R -n -E "key 102|key 172" /system/usr/keylayout /vendor/usr/keylayout 2>/dev/null') },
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
    try {
        if (-not $script:Capture) { throw 'Inicie uma sessão antes de marcar um evento.' }
        $label = Show-TextPrompt -Title 'Marcar evento observado' -Prompt 'O que acabou de acontecer? (ex.: HOME pressionado, Amazon apareceu, Projectivy apareceu)' -DefaultValue 'HOME pressionado'
        if ([string]::IsNullOrWhiteSpace($label)) { return }
        $hostBefore = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $device = Invoke-AdbText -Serial $script:Capture.Serial -Arguments @('shell','cat','/proc/uptime') -TimeoutSeconds 8
        $hostAfter = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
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

function Start-Capture {
    try {
        if ($script:Capture) { throw 'Já existe uma sessão de captura em andamento.' }
        $serial = Get-SelectedDevice
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        $dir = Join-Path $script:OutputRoot ("HOME_" + $stamp)
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        $script:Capture = [pscustomobject]@{
            Serial = $serial; Dir = $dir; Started = Get-Date; Logcat = $null; Getevent = $null
            LogcatErr = (Join-Path $dir 'logcat-stderr.txt'); GeteventErr = (Join-Path $dir 'getevent-stderr.txt')
        }
        $connectionType = if ($serial -match ':\d+$') { 'ADB pela rede' } else { 'ADB USB/serial' }
        $meta = @(
            'ProjectivyBridge Lab 0.2.7 HIBRIDO',
            ('Início: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff K')),
            ('Dispositivo: dispositivo ADB selecionado #' + (($script:comboDevices.SelectedIndex + 1).ToString())),
            ('Conexão: ' + $connectionType),
            'Modo: coleta passiva; nenhum comando HOME sintético será enviado.',
            'Observação: o identificador ADB/IP foi omitido deste relatório.'
        ) -join [Environment]::NewLine
        [System.IO.File]::WriteAllText((Join-Path $dir 'session-info.txt'), $meta)
        Add-UiLog 'Coletando estado inicial do Fire Stick...'
        Write-TimeSync -Serial $serial -Directory $dir -Label 'session_start'
        Save-DeviceSnapshot -Serial $serial -Directory $dir -Suffix 'pre'
        Start-ProbeCapture -Serial $serial -SessionId $stamp
        $logPath = Join-Path $dir 'logcat-live.txt'
        $getPath = Join-Path $dir 'getevent-live.txt'
        $logArgs = @('-s', $serial, 'logcat', '-v', 'monotonic', '-b', 'all', '-T', '1')
        $getArgs = @('-s', $serial, 'shell', 'getevent', '-lt')
        $script:Capture.Logcat = Start-Process -FilePath $script:AdbPath -ArgumentList ($logArgs -join ' ') -PassThru -WindowStyle Hidden -RedirectStandardOutput $logPath -RedirectStandardError $script:Capture.LogcatErr
        $script:Capture.Getevent = Start-Process -FilePath $script:AdbPath -ArgumentList ($getArgs -join ' ') -PassThru -WindowStyle Hidden -RedirectStandardOutput $getPath -RedirectStandardError $script:Capture.GeteventErr
        $script:ElapsedSeconds = 0
        $script:timerCapture.Start()
        $script:btnStart.Enabled = $false
        $script:btnStop.Enabled = $true
        $script:btnSnapshot.Enabled = $false
        Set-Status 'CAPTURANDO — pressione HOME no controle remoto.' 'DarkOrange'
        Add-UiLog 'Captura iniciada. Faça os testes físicos e depois clique em Finalizar sessão.'
        Add-UiLog 'Teste sugerido: HOME uma vez; duas vezes rapidamente; HOME já no Projectivy; HOME ao sair de outro app.'
    } catch {
        $failure = $_.Exception.Message
        if ($script:Capture) {
            $failedCapture = $script:Capture
            Stop-ProcessQuietly $failedCapture.Logcat
            Stop-ProcessQuietly $failedCapture.Getevent
            if ($script:ProbeSessionId) {
                Stop-AndPull-Probe -Serial $failedCapture.Serial -Directory $failedCapture.Dir -SessionId $script:ProbeSessionId
                $script:ProbeSessionId = $null
            }
            $script:Capture = $null
        }
        if ($script:btnStart) { $script:btnStart.Enabled = $true }
        if ($script:btnStop) { $script:btnStop.Enabled = $false }
        if ($script:btnSnapshot) { $script:btnSnapshot.Enabled = $true }
        Add-UiLog $failure 'ERROR'
        Set-Status 'Não foi possível iniciar a captura.' 'Firebrick'
    }
}

function Stop-ProcessQuietly {
    param($Process)
    if ($Process) {
        try {
            if (-not $Process.HasExited) { $Process.Kill(); [void]$Process.WaitForExit(3000) }
        } catch { }
    }
}

function Build-SessionReport {
    param([string]$Directory)
    $getPath = Join-Path $Directory 'getevent-live.txt'
    $logPath = Join-Path $Directory 'logcat-live.txt'
    $getText = ''; $logText = ''
    if (Test-Path $getPath) { $getText = [System.IO.File]::ReadAllText($getPath) }
    if (Test-Path $logPath) { $logText = [System.IO.File]::ReadAllText($logPath) }
    $getErr = ''; $logErr = ''
    if (Test-Path (Join-Path $Directory 'getevent-stderr.txt')) { $getErr = [System.IO.File]::ReadAllText((Join-Path $Directory 'getevent-stderr.txt')) }
    if (Test-Path (Join-Path $Directory 'logcat-stderr.txt')) { $logErr = [System.IO.File]::ReadAllText((Join-Path $Directory 'logcat-stderr.txt')) }

    $getLines = @($getText -split "`r?`n" | Where-Object { $_ -match '(?i)KEY_HOME|KEYCODE_HOME|EV_KEY.*(0066|HOME)|\bHOME\b' })
    $logLines = @($logText -split "`r?`n" | Where-Object { $_ -match '(?i)KEYCODE_HOME|KEY_HOME|ActivityTaskManager|WindowManager|Displayed |START u\d|ResumedActivity|mCurrentFocus|InputDispatcher|PhoneWindowManager' })
    $decodedHome = New-Object System.Collections.Generic.List[string]
    foreach ($line in ($getText -split "`r?`n")) {
        if ($line -match '^\s*\[\s*(?<ts>[0-9.]+)\]\s+(?:\S+:\s*)?EV_KEY\s+(?<code>\S+)\s+(?<value>\S+)') {
            $ts = $matches['ts']; $code = $matches['code']; $value = $matches['value']; $isHome = ($code -match '(?i)KEY_HOME|^0*66$|^0x0*66$')
            if ($isHome) {
                $action = switch -Regex ($value) { '^(1|00000001|DOWN)$' { 'DOWN' ; break } '^(0|00000000|UP)$' { 'UP' ; break } '^(2|00000002|REPEAT)$' { 'REPEAT' ; break } default { 'VALOR=' + $value } }
                $decodedHome.Add(($ts + ' | ' + $code + ' | ' + $action + ' | ' + $line))
            }
        }
    }
    $permissions = if ($getErr -match '(?i)permission denied|access denied|operation not permitted') { 'getevent bloqueado por permissão' } elseif ($getText.Length -gt 0) { 'getevent produziu dados (verificar conteúdo)' } else { 'getevent sem saída detectável' }
    $homeFinding = if ($decodedHome.Count -gt 0) { 'Eventos EV_KEY candidatos a HOME foram decodificados. Confira home-event-decode.txt e o keylayout para confirmar o significado.' } elseif ($getLines.Count -gt 0) { 'Linhas candidatas HOME foram encontradas, mas não foi possível decodificar uma sequência DOWN/UP com segurança.' } elseif ($permissions -match 'bloqueado') { 'Não foi possível ler os eventos brutos: permissão negada. Isso não prova que o controle não enviou HOME.' } else { 'Nenhuma linha HOME foi reconhecida automaticamente. A captura pode não ter exposto o evento ou o código pode depender do keylayout.' }
    $report = @(
        'PROJECTIVYBRIDGE LAB — RELATÓRIO DE CAPTURA HOME',
        ('Gerado: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')),
        '',
        'RESULTADO DA COLETA',
        ('- getevent: ' + $permissions),
        ('- Linhas HOME candidatas em getevent: ' + $getLines.Count),
        ('- Eventos DOWN/UP/REPEAT decodificados como possível HOME: ' + $decodedHome.Count),
        ('- Linhas relevantes em logcat: ' + $logLines.Count),
        '',
        'INTERPRETAÇÃO INICIAL',
        ('- ' + $homeFinding),
        '- logcat e dumpsys ajudam a reconstruir mudanças de atividade/janela, mas não garantem registrar cada evento HOME interno.',
        '- KEYCODE_HOME (Android) é tratado pelo framework e não é entregue normalmente aos aplicativos. O evento bruto do kernel, quando acessível, pode mostrar um código Linux diferente e depende do mapeamento .kl.',
        '- Ausência de registro não equivale à ausência do pressionamento. Verifique permissões, dispositivo de entrada e keylayout.',
        '',
        'ARQUIVOS PRINCIPAIS',
        '- getevent-live.txt: sequência bruta do subsistema de entrada, se acessível.',
        '- home-event-decode.txt: leitura preliminar de EV_KEY candidatos a HOME; confirme o keylayout.',
        '- logcat-live.txt: registros do sistema durante a sessão.',
        '- input-dumpsys-pre/post.txt: estado do Input Manager antes/depois.',
        '- input-devices-pre/post.txt: dispositivos reconhecidos pelo kernel.',
        '- input-keylayout-hits-pre/post.txt: linhas de mapeamento candidatas.',
        '- window-dumpsys-pre/post.txt e activity-dumpsys-pre/post.txt: estado de janelas/atividades.',
        '- memory-*: memória e processos para comparação antes/depois.',
        '- probe-internal.jsonl / probe-events.csv: telemetria local do APK, se autorizada e disponível.',
        '- clock-sync.jsonl: alinhamento aproximado do relógio do PC com o uptime do Fire TV.',
        '- event-markers.jsonl: anotações manuais do que foi visto/pressionado durante a sessão.',
        '',
        'IMPORTANTE',
        'Este relatório é diagnóstico preliminar. Não atribui causalidade nem declara que a Amazon apareceu sem evidência temporal suficiente.'
    ) -join [Environment]::NewLine
    [System.IO.File]::WriteAllText((Join-Path $Directory 'RELATORIO.txt'), $report, ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'home-events-extract.txt'), [string[]]$getLines, ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'home-event-decode.txt'), [string[]]$decodedHome.ToArray(), ([System.Text.UTF8Encoding]::new($true)))
    [System.IO.File]::WriteAllLines((Join-Path $Directory 'focus-events-extract.txt'), [string[]]$logLines, ([System.Text.UTF8Encoding]::new($true)))
}

function Finish-Capture {
    if (-not $script:Capture) { return }
    $script:timerCapture.Stop()
    $capture = $script:Capture
    Add-UiLog 'Encerrando os fluxos de captura...'
    Stop-ProcessQuietly $capture.Logcat
    Stop-ProcessQuietly $capture.Getevent
    Add-UiLog 'Encerrando e sincronizando a sonda interna...'
    Stop-AndPull-Probe -Serial $capture.Serial -Directory $capture.Dir -SessionId $script:ProbeSessionId
    $script:ProbeSessionId = $null
    Add-UiLog 'Coletando estado final do Fire Stick...'
    Save-DeviceSnapshot -Serial $capture.Serial -Directory $capture.Dir -Suffix 'post'
    Write-TimeSync -Serial $capture.Serial -Directory $capture.Dir -Label 'session_end'
    Build-ProbeSummary -Directory $capture.Dir
    Build-SessionReport -Directory $capture.Dir
    $zipPath = $capture.Dir + '.zip'
    try {
        if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
        [System.IO.Compression.ZipFile]::CreateFromDirectory($capture.Dir, $zipPath)
        Add-UiLog "Relatório concluído: $zipPath" 'SUCCESS'
    } catch { Add-UiLog "Relatório salvo em pasta, mas não foi possível compactar: $($_.Exception.Message)" 'WARN' }
    $script:Capture = $null
    $script:btnStart.Enabled = $true
    $script:btnStop.Enabled = $false
    $script:btnSnapshot.Enabled = $true
    Set-Status 'Captura finalizada. Relatório disponível em Relatorios.' 'SeaGreen'
    try { Start-Process explorer.exe -ArgumentList ('"' + $capture.Dir + '"') } catch { }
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
$form = New-Object System.Windows.Forms.Form
$script:form = $form
$form.Text = 'ProjectivyBridge Lab  |  Diagnóstico e pesquisa'
$form.StartPosition = 'CenterScreen'
$form.Size = New-Object System.Drawing.Size(1080, 760)
$form.MinimumSize = New-Object System.Drawing.Size(960, 680)
$form.BackColor = [System.Drawing.Color]::FromArgb(18, 24, 34)
$form.ForeColor = [System.Drawing.Color]::FromArgb(230, 236, 244)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9)

$header = New-Object System.Windows.Forms.Panel
$header.Location = New-Object System.Drawing.Point(0,0); $header.Size = New-Object System.Drawing.Size(1064,112)
$header.BackColor = [System.Drawing.Color]::FromArgb(25, 35, 49)
$form.Controls.Add($header)
$title = New-Object System.Windows.Forms.Label
$title.Text = 'PROJECTIVYBRIDGE LAB'; $title.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 19, [System.Drawing.FontStyle]::Bold)
$title.ForeColor = [System.Drawing.Color]::White; $title.Location = New-Object System.Drawing.Point(24,15); $title.Size = New-Object System.Drawing.Size(520,36)
$subtitle = New-Object System.Windows.Forms.Label
$subtitle.Text = 'Sonda Android + captura externa ADB  •  Linha do tempo  •  Diagnóstico passivo'
$subtitle.ForeColor = [System.Drawing.Color]::FromArgb(174,190,210); $subtitle.Location = New-Object System.Drawing.Point(27,57); $subtitle.Size = New-Object System.Drawing.Size(700,25)
$version = New-Object System.Windows.Forms.Label
$version.Text = 'v0.2.7'; $version.ForeColor = [System.Drawing.Color]::FromArgb(105,191,255); $version.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10, [System.Drawing.FontStyle]::Bold)
$version.Location = New-Object System.Drawing.Point(950,26); $version.Size = New-Object System.Drawing.Size(80,25); $version.TextAlign = 'MiddleRight'
$header.Controls.AddRange(@($title,$subtitle,$version))

$lblDevice = New-Object System.Windows.Forms.Label; $lblDevice.Text = 'Fire Stick conectado'; $lblDevice.Location = New-Object System.Drawing.Point(24,130); $lblDevice.Size = New-Object System.Drawing.Size(150,22)
$script:comboDevices = New-Object System.Windows.Forms.ComboBox; $script:comboDevices.DropDownStyle = 'DropDownList'; $script:comboDevices.Location = New-Object System.Drawing.Point(24,155); $script:comboDevices.Size = New-Object System.Drawing.Size(520,30); $script:comboDevices.Anchor = 'Top,Left,Right'
$btnRefresh = New-Object System.Windows.Forms.Button; $btnRefresh.Text = 'Atualizar'; $btnRefresh.Location = New-Object System.Drawing.Point(554,153); $btnRefresh.Size = New-Object System.Drawing.Size(92,32)
$btnConnect = New-Object System.Windows.Forms.Button; $btnConnect.Text = 'Conectar IP'; $btnConnect.Location = New-Object System.Drawing.Point(654,153); $btnConnect.Size = New-Object System.Drawing.Size(108,32)
$btnLocate = New-Object System.Windows.Forms.Button; $btnLocate.Text = 'Localizar ADB'; $btnLocate.Location = New-Object System.Drawing.Point(770,153); $btnLocate.Size = New-Object System.Drawing.Size(112,32)
$btnDownload = New-Object System.Windows.Forms.Button; $btnDownload.Text = 'Baixar ADB'; $btnDownload.Location = New-Object System.Drawing.Point(890,153); $btnDownload.Size = New-Object System.Drawing.Size(118,32)
$form.Controls.AddRange(@($lblDevice,$script:comboDevices,$btnRefresh,$btnConnect,$btnLocate,$btnDownload))

$card = New-Object System.Windows.Forms.Panel
$card.Location = New-Object System.Drawing.Point(24,205); $card.Size = New-Object System.Drawing.Size(1010,185); $card.BackColor = [System.Drawing.Color]::FromArgb(28,38,53); $card.Anchor = 'Top,Left,Right'
$form.Controls.Add($card)
$cardTitle = New-Object System.Windows.Forms.Label; $cardTitle.Text = 'CAPTURA HOME'; $cardTitle.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 12, [System.Drawing.FontStyle]::Bold); $cardTitle.Location = New-Object System.Drawing.Point(18,15); $cardTitle.Size = New-Object System.Drawing.Size(240,27)
$cardText = New-Object System.Windows.Forms.Label; $cardText.Text = "Inicie a sessão e pressione o HOME físico. O Windows captura getevent + logcat + dumpsys; a sonda APK registra memória e eventos locais autorizados.`r`n`r`nSequência: HOME uma vez  •  duas vezes rapidamente  •  HOME já no Projectivy  •  HOME após abrir outro aplicativo."
$cardText.Location = New-Object System.Drawing.Point(20,50); $cardText.Size = New-Object System.Drawing.Size(970,60); $cardText.ForeColor = [System.Drawing.Color]::FromArgb(183,198,216)
$script:lblCaptureTimer = New-Object System.Windows.Forms.Label; $script:lblCaptureTimer.Text = '00:00 / limite 02:00'; $script:lblCaptureTimer.Location = New-Object System.Drawing.Point(20,124); $script:lblCaptureTimer.Size = New-Object System.Drawing.Size(190,24); $script:lblCaptureTimer.ForeColor = [System.Drawing.Color]::FromArgb(105,191,255)
$script:btnStart = New-Object System.Windows.Forms.Button; $script:btnStart.Text = 'Iniciar sessão'; $script:btnStart.Location = New-Object System.Drawing.Point(690,119); $script:btnStart.Size = New-Object System.Drawing.Size(130,40); $script:btnStart.BackColor = [System.Drawing.Color]::FromArgb(31,130,99); $script:btnStart.ForeColor = [System.Drawing.Color]::White; $script:btnStart.FlatStyle = 'Flat'
$script:btnStop = New-Object System.Windows.Forms.Button; $script:btnStop.Text = 'Finalizar e gerar relatório'; $script:btnStop.Location = New-Object System.Drawing.Point(830,119); $script:btnStop.Size = New-Object System.Drawing.Size(160,40); $script:btnStop.Enabled = $false; $script:btnStop.BackColor = [System.Drawing.Color]::FromArgb(151,69,69); $script:btnStop.ForeColor = [System.Drawing.Color]::White; $script:btnStop.FlatStyle = 'Flat'
$card.Controls.AddRange(@($cardTitle,$cardText,$script:lblCaptureTimer,$script:btnStart,$script:btnStop))

$btnSnapshot = New-Object System.Windows.Forms.Button; $script:btnSnapshot = $btnSnapshot
$btnSnapshot.Text = 'Snapshot'; $btnSnapshot.Location = New-Object System.Drawing.Point(24,405); $btnSnapshot.Size = New-Object System.Drawing.Size(105,36); $btnSnapshot.BackColor = [System.Drawing.Color]::FromArgb(47,68,92); $btnSnapshot.ForeColor = [System.Drawing.Color]::White; $btnSnapshot.FlatStyle = 'Flat'
$btnCompare = New-Object System.Windows.Forms.Button; $btnCompare.Text = 'Comparar versões'; $btnCompare.Location = New-Object System.Drawing.Point(137,405); $btnCompare.Size = New-Object System.Drawing.Size(145,36); $btnCompare.BackColor = [System.Drawing.Color]::FromArgb(47,68,92); $btnCompare.ForeColor = [System.Drawing.Color]::White; $btnCompare.FlatStyle = 'Flat'
$btnInstallProbe = New-Object System.Windows.Forms.Button; $btnInstallProbe.Text = 'Instalar sonda APK'; $btnInstallProbe.Location = New-Object System.Drawing.Point(290,405); $btnInstallProbe.Size = New-Object System.Drawing.Size(145,36); $btnInstallProbe.BackColor = [System.Drawing.Color]::FromArgb(31,105,120); $btnInstallProbe.ForeColor = [System.Drawing.Color]::White; $btnInstallProbe.FlatStyle = 'Flat'
$btnOpenProbe = New-Object System.Windows.Forms.Button; $btnOpenProbe.Text = 'Abrir sonda'; $btnOpenProbe.Location = New-Object System.Drawing.Point(443,405); $btnOpenProbe.Size = New-Object System.Drawing.Size(110,36); $btnOpenProbe.BackColor = [System.Drawing.Color]::FromArgb(31,105,120); $btnOpenProbe.ForeColor = [System.Drawing.Color]::White; $btnOpenProbe.FlatStyle = 'Flat'
$btnMark = New-Object System.Windows.Forms.Button; $btnMark.Text = 'Marcar evento'; $btnMark.Location = New-Object System.Drawing.Point(560,405); $btnMark.Size = New-Object System.Drawing.Size(112,36); $btnMark.BackColor = [System.Drawing.Color]::FromArgb(105,83,137); $btnMark.ForeColor = [System.Drawing.Color]::White; $btnMark.FlatStyle = 'Flat'
$script:lblStatus = New-Object System.Windows.Forms.Label; $script:lblStatus.Text = 'Verificando ADB...'; $script:lblStatus.Location = New-Object System.Drawing.Point(682,411); $script:lblStatus.Size = New-Object System.Drawing.Size(342,25); $script:lblStatus.Anchor = 'Top,Left,Right'; $script:lblStatus.ForeColor = [System.Drawing.Color]::FromArgb(105,191,255)
$form.Controls.AddRange(@($btnSnapshot,$btnCompare,$btnInstallProbe,$btnOpenProbe,$btnMark,$script:lblStatus))

$logLabel = New-Object System.Windows.Forms.Label; $logLabel.Text = 'ATIVIDADE DO LABORATÓRIO'; $logLabel.Location = New-Object System.Drawing.Point(24,458); $logLabel.Size = New-Object System.Drawing.Size(350,22); $logLabel.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10, [System.Drawing.FontStyle]::Bold)
$script:txtLog = New-Object System.Windows.Forms.RichTextBox; $script:txtLog.Location = New-Object System.Drawing.Point(24,485); $script:txtLog.Size = New-Object System.Drawing.Size(1010,200); $script:txtLog.Anchor = 'Top,Bottom,Left,Right'; $script:txtLog.ReadOnly = $true; $script:txtLog.BackColor = [System.Drawing.Color]::FromArgb(11,16,24); $script:txtLog.ForeColor = [System.Drawing.Color]::FromArgb(206,221,238); $script:txtLog.BorderStyle = 'FixedSingle'; $script:txtLog.Font = New-Object System.Drawing.Font('Consolas', 9)
$footer = New-Object System.Windows.Forms.Label; $footer.Text = 'Modo passivo • Sem root • Sem limpeza de RAM • A sonda é opcional • Relatórios em %LOCALAPPDATA%\ProjectivyBridgeLab\Relatorios'; $footer.Location = New-Object System.Drawing.Point(24,695); $footer.Size = New-Object System.Drawing.Size(900,20); $footer.ForeColor = [System.Drawing.Color]::FromArgb(132,149,170); $footer.Anchor = 'Bottom,Left'
$form.Controls.AddRange(@($logLabel,$script:txtLog,$footer))

$script:timerCapture = New-Object System.Windows.Forms.Timer
$script:timerCapture.Interval = 1000
$script:timerCapture.Add_Tick({
    $script:ElapsedSeconds++
    $script:lblCaptureTimer.Text = ('{0:mm\:ss} / limite 02:00' -f [TimeSpan]::FromSeconds($script:ElapsedSeconds))
    if ($script:ElapsedSeconds -ge $script:MaxCaptureSeconds) {
        Add-UiLog 'Limite de 120 segundos alcançado; encerrando para manter a coleta curta.' 'WARN'
        Finish-Capture
    }
})

$btnRefresh.Add_Click({ Refresh-AdbDevices })
$btnConnect.Add_Click({ Connect-WifiDevice })
$btnLocate.Add_Click({ Locate-Adb })
$btnDownload.Add_Click({ Download-Adb })
$script:btnStart.Add_Click({ Start-Capture })
$script:btnStop.Add_Click({ Finish-Capture })
$btnSnapshot.Add_Click({ Take-StandaloneSnapshot })
$btnCompare.Add_Click({ Compare-BridgeReferences })
$btnInstallProbe.Add_Click({ Install-Probe })
$btnOpenProbe.Add_Click({ Open-Probe })
$btnMark.Add_Click({ Add-EventMarker })
$form.Add_FormClosing({ if ($script:Capture) { Finish-Capture } })
$form.Add_Shown({
    $script:AdbPath = Find-Adb
    if ($script:AdbPath) { Add-UiLog "ADB encontrado: $script:AdbPath" } else { Add-UiLog 'ADB não localizado. Use Baixar ADB ou Localizar ADB.' 'WARN' }
    Refresh-AdbDevices
})

[void]$form.ShowDialog()
