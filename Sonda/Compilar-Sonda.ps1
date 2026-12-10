$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$GradleVersion = '8.7'
$GradleZipName = "gradle-$GradleVersion-bin.zip"
$GradleUri = "https://services.gradle.org/distributions/$GradleZipName"
$GradleSha256 = '544c35d6bd849ae8a5ed0bcea39ba677dc40f49df7d1835561582da2009b961d'
$CacheRoot = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\gradle'
$GradleHome = Join-Path $CacheRoot "gradle-$GradleVersion"
$GradleExe = Join-Path $GradleHome 'bin\gradle.bat'
$SdkToolsVersion = '15859902'
$SdkToolsZipName = "commandlinetools-win-$SdkToolsVersion`_latest.zip"
$SdkToolsUri = "https://dl.google.com/android/repository/$SdkToolsZipName"
$SdkToolsSha256 = '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
$BuildLog = Join-Path $PSScriptRoot 'compilacao-sonda.log'

function Invoke-CapturedProcess {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string]$Arguments
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = $Arguments
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $psi
    if (-not $process.Start()) { throw "Nao foi possivel iniciar: $FilePath" }
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    $process.WaitForExit()
    $stdout = $stdoutTask.Result
    $stderr = $stderrTask.Result
    $combined = $stdout
    if (-not [string]::IsNullOrWhiteSpace($stderr)) {
        $combined += [Environment]::NewLine + $stderr
    }
    return [pscustomobject]@{ Text = $combined; ExitCode = $process.ExitCode }
}

function Get-JavaMajorVersion {
    param([Parameter(Mandatory = $true)][string]$JavaPath)
    $result = Invoke-CapturedProcess -FilePath $JavaPath -Arguments '-version'
    if ($result.ExitCode -ne 0) { return $null }
    if ($result.Text -match '(?i)\bversion\s+"(?<major>\d+)') {
        return [int]$matches['major']
    }
    if ($result.Text -match '(?i)\b(?:openjdk|java)\s+(?<major>\d+)(?:[._+\-]|\s)') {
        return [int]$matches['major']
    }
    return $null
}


function Install-TemurinJdk17 {
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA nao esta definido; nao foi possivel criar o cache local do JDK.' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'A instalacao automatica do JDK requer Windows 64 bits. Instale manualmente um JDK 17 x86 compativel.' }

    $jdkCache = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\jdk'
    $jdkHome = Join-Path $jdkCache 'temurin-17'
    $stage = Join-Path $jdkCache ('temurin-17-extract-' + [guid]::NewGuid().ToString('N'))
    $zipPath = Join-Path $jdkCache 'temurin-17-windows-x64.zip'
    $metadataUri = 'https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'

    New-Item -ItemType Directory -Force -Path $jdkCache | Out-Null
    Write-Host ''
    Write-Host 'Nenhum JDK compativel foi encontrado. Baixando Eclipse Temurin JDK 17 (somente para este usuario)...' -ForegroundColor Yellow
    Write-Host 'O Java 27 instalado permanecera intacto; o JDK 17 sera armazenado no cache do ProjectivyBridge Lab.' -ForegroundColor Gray

    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $client = New-Object System.Net.WebClient
    $client.Encoding = [System.Text.Encoding]::UTF8
    $client.Headers.Add('User-Agent', 'ProjectivyBridgeLab/0.2.8')
    try {
        $metadataText = $client.DownloadString($metadataUri)
        $metadata = ConvertFrom-Json -InputObject $metadataText
        $asset = $null
        if ($metadata -is [array]) {
            $asset = $metadata | Where-Object { $_.binary.image_type -eq 'jdk' -and $_.binary.os -eq 'windows' -and $_.binary.architecture -eq 'x64' } | Select-Object -First 1
        } else {
            $asset = $metadata
        }
        $package = $null
        if ($asset -and $asset.binary -and $asset.binary.package) {
            $package = $asset.binary.package
        } elseif ($asset -and $asset.binaries) {
            $binary = $asset.binaries | Where-Object { $_.image_type -eq 'jdk' -and $_.os -eq 'windows' -and $_.architecture -eq 'x64' } | Select-Object -First 1
            if ($binary) { $package = $binary.package }
        }
        if (-not $package -or [string]::IsNullOrWhiteSpace([string]$package.link) -or [string]::IsNullOrWhiteSpace([string]$package.checksum)) {
            throw 'A API do Adoptium nao retornou o link e o SHA-256 do JDK 17.'
        }

        if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
        if ($package.size) {
            $sizeMb = [math]::Round(([double]$package.size / 1MB), 1)
            Write-Host "Download do JDK 17: aproximadamente $sizeMb MB."
        }
        $client.DownloadFile([string]$package.link, $zipPath)
    } catch {
        throw ("Nao foi possivel baixar os metadados ou o JDK 17 do Eclipse Adoptium. Verifique a internet/DNS e tente novamente. URL de referencia: $metadataUri. Detalhe: $($_.Exception.Message)")
    } finally {
        $client.Dispose()
    }

    try {
        if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) { throw 'O arquivo ZIP do JDK nao foi criado.' }
        if ($package.size -and (Get-Item -LiteralPath $zipPath).Length -ne [long]$package.size) {
            throw 'O tamanho do arquivo baixado nao corresponde ao tamanho informado pelo Adoptium.'
        }
        $expectedHash = ([string]$package.checksum).Trim().ToLowerInvariant()
        $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
            throw 'A verificacao SHA-256 do JDK falhou. O arquivo baixado foi descartado.'
        }
        Write-Host 'SHA-256 do JDK confirmado. Extraindo...' -ForegroundColor Green
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
        New-Item -ItemType Directory -Force -Path $stage | Out-Null
        Expand-Archive -LiteralPath $zipPath -DestinationPath $stage -Force
        $javaExe = Get-ChildItem -LiteralPath $stage -Filter 'java.exe' -File -Recurse | Where-Object { $_.FullName -match '[\\/]bin[\\/]java\.exe$' } | Select-Object -First 1
        if (-not $javaExe) { throw 'O ZIP baixado nao contem bin\java.exe.' }
        $extractedHome = Split-Path (Split-Path $javaExe.FullName -Parent) -Parent
        if (Test-Path -LiteralPath $jdkHome) { Remove-Item -LiteralPath $jdkHome -Recurse -Force }
        Move-Item -LiteralPath $extractedHome -Destination $jdkHome
        $installedJava = Join-Path $jdkHome 'bin\java.exe'
        $installedMajor = Get-JavaMajorVersion -JavaPath $installedJava
        if ($installedMajor -ne 17) { throw "O JDK baixado deveria ser 17, mas a versao detectada foi '$installedMajor'." }
        Write-Host "JDK 17 instalado no cache local: $jdkHome" -ForegroundColor Green
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
        if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue }
    }
}

function Add-JavaCandidate {
    param([string]$Path, [System.Collections.Generic.List[string]]$List)
    if ([string]::IsNullOrWhiteSpace($Path)) { return }
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        $resolved = (Resolve-Path -LiteralPath $Path).Path
        if (-not $List.Contains($resolved)) { $List.Add($resolved) }
    }
}

function Find-CompatibleJava {
    $candidates = New-Object 'System.Collections.Generic.List[string]'
    foreach ($homeVar in @($env:JAVA_HOME, $env:STUDIO_JDK)) {
        if ($homeVar) { Add-JavaCandidate -Path (Join-Path $homeVar 'bin\java.exe') -List $candidates }
    }
    if ($env:LOCALAPPDATA) {
        $cachedJdk = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\jdk\temurin-17\bin\java.exe'
        Add-JavaCandidate -Path $cachedJdk -List $candidates
    }

    $studioRoots = New-Object 'System.Collections.Generic.List[string]'
    if ($env:ProgramFiles) {
        $androidRoot = Join-Path $env:ProgramFiles 'Android'
        if (Test-Path -LiteralPath $androidRoot) {
            Get-ChildItem -LiteralPath $androidRoot -Directory -Filter 'Android Studio*' -ErrorAction SilentlyContinue | ForEach-Object {
                $studioRoots.Add((Join-Path $_.FullName 'jbr'))
            }
        }
        $studioRoots.Add((Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'))
    }
    if (${env:ProgramFiles(x86)}) {
        $studioRoots.Add((Join-Path ${env:ProgramFiles(x86)} 'Android\Android Studio\jbr'))
    }
    if ($env:LOCALAPPDATA) {
        $studioRoots.Add((Join-Path $env:LOCALAPPDATA 'Programs\Android Studio\jbr'))
    }
    foreach ($root in $studioRoots) { Add-JavaCandidate -Path (Join-Path $root 'bin\java.exe') -List $candidates }

    foreach ($base in @(
        (Join-Path $env:ProgramFiles 'Eclipse Adoptium'),
        (Join-Path $env:ProgramFiles 'Java'),
        (Join-Path $env:ProgramFiles 'Microsoft'),
        (Join-Path $env:ProgramFiles 'BellSoft')
    )) {
        if ($base -and (Test-Path -LiteralPath $base)) {
            Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -match '(?i)(jdk|jbr)' } |
                ForEach-Object { Add-JavaCandidate -Path (Join-Path $_.FullName 'bin\java.exe') -List $candidates }
        }
    }

    $systemJava = Get-Command java.exe -ErrorAction SilentlyContinue
    if ($systemJava) {
        $systemPath = $systemJava.Source
        if (-not $systemPath) { $systemPath = $systemJava.Path }
        Add-JavaCandidate -Path $systemPath -List $candidates
    }

    $tested = New-Object 'System.Collections.Generic.List[string]'
    foreach ($candidate in $candidates) {
        try {
            $major = Get-JavaMajorVersion -JavaPath $candidate
            if ($null -ne $major) {
                $tested.Add("Java $major - $candidate")
                # Gradle 8.7 runs on Java 17 through 21. Java 22 runtime support starts in Gradle 8.8.
                if ($major -ge 17 -and $major -le 21) {
                    return [pscustomobject]@{ Path = $candidate; Major = $major; Tested = $tested.ToArray() }
                }
            } else {
                $tested.Add("Versao nao identificada - $candidate")
            }
        } catch {
            $tested.Add("Falha ao consultar - $candidate : $($_.Exception.Message)")
        }
    }
    return [pscustomobject]@{ Path = $null; Major = 0; Tested = $tested.ToArray() }
}

function Find-AndroidSdkRoot {
    $candidates = New-Object 'System.Collections.Generic.List[string]'
    foreach ($root in @($env:ANDROID_SDK_ROOT, $env:ANDROID_HOME)) {
        if (-not [string]::IsNullOrWhiteSpace($root) -and -not $candidates.Contains($root)) {
            $candidates.Add($root)
        }
    }
    if ($env:LOCALAPPDATA) {
        $defaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
        if (-not $candidates.Contains($defaultSdk)) { $candidates.Add($defaultSdk) }
    }
    if ($env:USERPROFILE) {
        $defaultSdk = Join-Path $env:USERPROFILE 'AppData\Local\Android\Sdk'
        if (-not $candidates.Contains($defaultSdk)) { $candidates.Add($defaultSdk) }
    }
    $propertiesFile = Join-Path $PSScriptRoot 'local.properties'
    if (Test-Path -LiteralPath $propertiesFile) {
        $sdkLine = Get-Content -LiteralPath $propertiesFile | Where-Object { $_ -match '^\s*sdk\.dir\s*=' } | Select-Object -First 1
        if ($sdkLine -match '^\s*sdk\.dir\s*=(.*)$') {
            $sdkFromFile = $matches[1].Trim() -replace '\\:', ':' -replace '\\\\', '\'
            $sdkFromFile = [Environment]::ExpandEnvironmentVariables($sdkFromFile)
            if ($sdkFromFile -and -not $candidates.Contains($sdkFromFile)) { $candidates.Insert(0, $sdkFromFile) }
        }
    }
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Container) {
            $resolvedCandidate = (Resolve-Path -LiteralPath $candidate).Path
            $writeProbe = Join-Path $resolvedCandidate ('.pblab-write-test-' + [guid]::NewGuid().ToString('N'))
            try {
                [System.IO.File]::WriteAllText($writeProbe, 'test')
                Remove-Item -LiteralPath $writeProbe -Force -ErrorAction SilentlyContinue
                return $resolvedCandidate
            } catch {
                Remove-Item -LiteralPath $writeProbe -Force -ErrorAction SilentlyContinue
                Write-Host "SDK ignorado por falta de permissao de escrita: $resolvedCandidate" -ForegroundColor Yellow
            }
        }
    }
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA nao esta definido; nao foi possivel criar o Android SDK local.' }
    return (Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\android-sdk')
}

function Find-SdkManager {
    param([Parameter(Mandatory = $true)][string]$SdkRoot)
    $preferred = Join-Path $SdkRoot 'cmdline-tools\latest\bin\sdkmanager.bat'
    if (Test-Path -LiteralPath $preferred -PathType Leaf) { return $preferred }
    $toolsRoot = Join-Path $SdkRoot 'cmdline-tools'
    if (Test-Path -LiteralPath $toolsRoot -PathType Container) {
        $versions = Get-ChildItem -LiteralPath $toolsRoot -Directory -ErrorAction SilentlyContinue |
            Sort-Object { try { [long]$_.Name } catch { 0 } } -Descending
        foreach ($version in $versions) {
            $candidate = Join-Path $version.FullName 'bin\sdkmanager.bat'
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
        }
    }
    return $null
}

function Install-AndroidCommandLineTools {
    param([Parameter(Mandatory = $true)][string]$SdkRoot)
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA nao esta definido; nao foi possivel armazenar o download das ferramentas Android.' }
    $downloadRoot = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\downloads'
    $stage = Join-Path $downloadRoot ('android-cli-' + [guid]::NewGuid().ToString('N'))
    $zipPath = Join-Path $downloadRoot $SdkToolsZipName
    New-Item -ItemType Directory -Force -Path $downloadRoot | Out-Null
    New-Item -ItemType Directory -Force -Path $SdkRoot | Out-Null

    Write-Host ''
    Write-Host 'Android SDK Manager nao encontrado. Baixando as ferramentas oficiais de linha de comando do Google...' -ForegroundColor Yellow
    Write-Host 'Download aproximado: 156 MB. O pacote e validado por SHA-256 antes da extracao.' -ForegroundColor Gray
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $client = New-Object System.Net.WebClient
    try {
        $client.Headers.Add('User-Agent', 'ProjectivyBridgeLab/0.2.8')
        if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
        $client.DownloadFile($SdkToolsUri, $zipPath)
    } catch {
        throw "Nao foi possivel baixar as ferramentas de linha de comando do Android. Verifique internet/DNS. URL: $SdkToolsUri. Detalhe: $($_.Exception.Message)"
    } finally {
        $client.Dispose()
    }

    try {
        if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) { throw 'O ZIP das ferramentas Android nao foi criado.' }
        if ((Get-Item -LiteralPath $zipPath).Length -lt 100MB) { throw 'O ZIP das ferramentas Android parece incompleto (menor que 100 MB).' }
        $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $SdkToolsSha256) {
            Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
            throw "SHA-256 das ferramentas Android nao confere. Esperado: $SdkToolsSha256. Obtido: $actualHash. Download descartado."
        }
        Write-Host 'SHA-256 das ferramentas Android confirmado. Extraindo...' -ForegroundColor Green
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
        New-Item -ItemType Directory -Force -Path $stage | Out-Null
        Expand-Archive -LiteralPath $zipPath -DestinationPath $stage -Force
        $toolsFolder = Join-Path $stage 'cmdline-tools'
        $sdkManager = Join-Path $toolsFolder 'bin\sdkmanager.bat'
        if (-not (Test-Path -LiteralPath $sdkManager -PathType Leaf)) { throw 'O pacote oficial extraido nao contem cmdline-tools\bin\sdkmanager.bat.' }
        $destinationParent = Join-Path $SdkRoot 'cmdline-tools'
        $destination = Join-Path $destinationParent $SdkToolsVersion
        New-Item -ItemType Directory -Force -Path $destinationParent | Out-Null
        if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Recurse -Force }
        Move-Item -LiteralPath $toolsFolder -Destination $destination
        $installedManager = Join-Path $destination 'bin\sdkmanager.bat'
        if (-not (Test-Path -LiteralPath $installedManager -PathType Leaf)) { throw 'A instalacao local do SDK Manager nao foi concluida.' }
        Write-Host "Android SDK Manager instalado: $installedManager" -ForegroundColor Green
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
        if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue }
    }
}

function Invoke-InteractiveBatch {
    param(
        [Parameter(Mandatory = $true)][string]$BatchFile,
        [Parameter(Mandatory = $true)][string[]]$Arguments
    )
    $quoted = @('"' + $BatchFile.Replace('"', '""') + '"')
    foreach ($argument in $Arguments) {
        $quoted += ('"' + $argument.Replace('"', '""') + '"')
    }
    $command = $quoted -join ' '
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = if ($env:ComSpec) { $env:ComSpec } else { Join-Path $env:SystemRoot 'System32\cmd.exe' }
    $psi.Arguments = '/d /s /c "' + $command + '"'
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $false
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $psi
    if (-not $process.Start()) { throw "Nao foi possivel iniciar: $BatchFile" }
    $process.WaitForExit()
    return $process.ExitCode
}

function Ensure-AndroidSdkPackages {
    param([Parameter(Mandatory = $true)][string]$SdkRoot)
    $platformJar = Join-Path $SdkRoot 'platforms\android-35\android.jar'
    $aapt2 = Join-Path $SdkRoot 'build-tools\35.0.0\aapt2.exe'
    $adbExe = Join-Path $SdkRoot 'platform-tools\adb.exe'
    $missing = @()
    if (-not (Test-Path -LiteralPath $platformJar -PathType Leaf)) { $missing += 'platforms;android-35' }
    if (-not (Test-Path -LiteralPath $aapt2 -PathType Leaf)) { $missing += 'build-tools;35.0.0' }
    if (-not (Test-Path -LiteralPath $adbExe -PathType Leaf)) { $missing += 'platform-tools' }
    if ($missing.Count -eq 0) { return }

    $sdkManager = Find-SdkManager -SdkRoot $SdkRoot
    if (-not $sdkManager) {
        Install-AndroidCommandLineTools -SdkRoot $SdkRoot
        $sdkManager = Find-SdkManager -SdkRoot $SdkRoot
    }
    if (-not $sdkManager) { throw 'Nao foi possivel localizar sdkmanager.bat depois de instalar as ferramentas oficiais.' }

    Write-Host ''
    Write-Host 'O Android SDK exige a aceitacao das licencas do Google pelo usuario.' -ForegroundColor Yellow
    Write-Host 'Revise os termos exibidos e digite y quando concordar. Essa etapa ocorre somente quando necessario.' -ForegroundColor Yellow
    $licenseExit = Invoke-InteractiveBatch -BatchFile $sdkManager -Arguments @("--sdk_root=$SdkRoot", '--licenses')
    if ($licenseExit -ne 0) { throw "O SDK Manager terminou a etapa de licencas com codigo $licenseExit. As licencas pendentes precisam ser aceitas para instalar o SDK." }

    Write-Host ''
    Write-Host 'Instalando automaticamente os componentes necessarios para compilar a sonda...' -ForegroundColor Cyan
    Write-Host ($missing -join ', ')
    $installArgs = @()
    foreach ($packageName in $missing) { $installArgs += $packageName }
    $installArgs += "--sdk_root=$SdkRoot"
    $installExit = Invoke-InteractiveBatch -BatchFile $sdkManager -Arguments $installArgs
    if ($installExit -ne 0) { throw "O SDK Manager falhou ao instalar os componentes Android (codigo $installExit). Consulte a conexao e execute novamente." }

    if (-not (Test-Path -LiteralPath $platformJar -PathType Leaf)) { throw "Android SDK Platform 35 nao foi instalada. Arquivo ausente: $platformJar" }
    if (-not (Test-Path -LiteralPath $aapt2 -PathType Leaf)) { throw "Android SDK Build-Tools 35.0.0 nao foi instalado. Arquivo ausente: $aapt2" }
    if (-not (Test-Path -LiteralPath $adbExe -PathType Leaf)) { Write-Host 'Aviso: Platform-Tools/ADB nao foi localizado; a compilacao funciona, mas o Lab ainda pode baixar o ADB pelo botao proprio.' -ForegroundColor Yellow }
    Write-Host 'Componentes Android instalados e verificados.' -ForegroundColor Green
}

Write-Host ''
Write-Host '=== ProjectivyBridge Lab - compilacao da sonda ===' -ForegroundColor Cyan
Write-Host 'Preparacao automatica: JDK 17 + Gradle 8.7 + Android SDK Platform 35 + Build-Tools 35.0.0.' -ForegroundColor Gray

# Java -version envia o resultado para stderr. O processo .NET captura stderr diretamente,
# sem passar pela camada de erros de comandos nativos do Windows PowerShell 5.1.
$java = Find-CompatibleJava
if (-not $java.Path) {
    Install-TemurinJdk17
    $java = Find-CompatibleJava
}
if (-not $java.Path) {
    $details = if ($java.Tested.Count -gt 0) { $java.Tested -join [Environment]::NewLine } else { 'Nenhum executavel Java conhecido foi localizado.' }
    throw ("JDK compativel ainda nao encontrado apos a tentativa de instalacao automatica. Configure JAVA_HOME para JDK 17 ou 21.`r`nVersoes/caminhos verificados:`r`n$details")
}
$env:JAVA_HOME = Split-Path (Split-Path $java.Path -Parent) -Parent
$env:PATH = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:PATH
Write-Host "Java selecionado: $($java.Major) ($($java.Path))" -ForegroundColor Green

# Localiza um SDK existente ou cria um SDK privado para o Lab; instala os pacotes ausentes.
$sdkPath = Find-AndroidSdkRoot
New-Item -ItemType Directory -Force -Path $sdkPath | Out-Null
$env:ANDROID_SDK_ROOT = $sdkPath
$env:ANDROID_HOME = $sdkPath
Ensure-AndroidSdkPackages -SdkRoot $sdkPath
$env:PATH = (Join-Path $sdkPath 'platform-tools') + ';' + $env:PATH
Write-Host "Android SDK pronto: $sdkPath" -ForegroundColor Green

# Salva o caminho do SDK para que a interface principal do Lab consiga localizar o ADB.
$sdkLocator = Join-Path $env:LOCALAPPDATA 'ProjectivyBridgeLab\android-sdk-root.txt'
New-Item -ItemType Directory -Force -Path (Split-Path $sdkLocator -Parent) | Out-Null
[System.IO.File]::WriteAllText($sdkLocator, $sdkPath, ([System.Text.UTF8Encoding]::new($false)))

# Gera local.properties com o SDK localizado. O escape segue o formato de Java Properties.
$sdkForProperties = $sdkPath -replace '\\', '\\'
$sdkForProperties = $sdkForProperties -replace ':', '\:'
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'local.properties'), "sdk.dir=$sdkForProperties`r`n", ([System.Text.UTF8Encoding]::new($false)))

# Sempre usa a distribuicao validada do Gradle 8.7; nao reutiliza um Gradle global de versao desconhecida.
if (-not (Test-Path -LiteralPath $GradleExe)) {
    New-Item -ItemType Directory -Force -Path $CacheRoot | Out-Null
    $zipPath = Join-Path $CacheRoot $GradleZipName
    if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
    Write-Host "Gradle $GradleVersion nao encontrado. Baixando a distribuicao oficial..." -ForegroundColor Yellow
    Write-Host $GradleUri
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $client = New-Object System.Net.WebClient
    try {
        $client.DownloadFile($GradleUri, $zipPath)
    } finally {
        $client.Dispose()
    }
    if (-not (Test-Path -LiteralPath $zipPath) -or (Get-Item -LiteralPath $zipPath).Length -lt 70000000) {
        Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
        throw 'O download do Gradle parece incompleto (arquivo menor que 70 MB). Verifique a conexao e tente novamente.'
    }
    $gradleHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($gradleHash -ne $GradleSha256) {
        Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
        throw "SHA-256 do Gradle nao confere. Esperado: $GradleSha256. Obtido: $gradleHash. Download descartado."
    }
    Write-Host 'SHA-256 do Gradle confirmado. Extraindo...' -ForegroundColor Green
    if (Test-Path -LiteralPath $GradleHome) { Remove-Item -LiteralPath $GradleHome -Recurse -Force }
    Expand-Archive -LiteralPath $zipPath -DestinationPath $CacheRoot -Force
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
}
if (-not (Test-Path -LiteralPath $GradleExe -PathType Leaf)) {
    throw "Gradle $GradleVersion nao foi encontrado apos a instalacao automatica: $GradleExe"
}

Write-Host ''
Write-Host 'Compilando APK. Na primeira execucao, plugins e dependencias Android serao baixados.' -ForegroundColor Cyan
Write-Host "Log completo: $BuildLog" -ForegroundColor Gray
if (Test-Path -LiteralPath $BuildLog) { Remove-Item -LiteralPath $BuildLog -Force }
$cmdExe = if ($env:ComSpec) { $env:ComSpec } else { Join-Path $env:SystemRoot 'System32\cmd.exe' }
$cmdArguments = '/d /s /c ""' + $GradleExe + '" --no-daemon --stacktrace assembleDebug > "' + $BuildLog + '" 2>&1"'
$build = Invoke-CapturedProcess -FilePath $cmdExe -Arguments $cmdArguments
if (Test-Path -LiteralPath $BuildLog) {
    Get-Content -LiteralPath $BuildLog -Tail 120 | ForEach-Object { Write-Host $_ }
}
if ($build.ExitCode -ne 0) {
    throw "Gradle encerrou com codigo $($build.ExitCode). O log completo esta em: $BuildLog. Verifique a conexao, o JDK e os componentes instalados do Android SDK."
}

$apk = Join-Path $PSScriptRoot 'app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path -LiteralPath $apk -PathType Leaf)) { throw 'Gradle terminou sem erro, mas o APK esperado nao foi encontrado.' }
$apkInfo = Get-Item -LiteralPath $apk
if ($apkInfo.Length -lt 4096) { throw 'O arquivo gerado e pequeno demais para ser um APK valido.' }

# O tamanho sozinho nao identifica um APK valido. Confere a estrutura ZIP e o pacote Android.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$apkArchive = $null
try {
    $apkArchive = [System.IO.Compression.ZipFile]::OpenRead($apk)
    $entryNames = @($apkArchive.Entries | ForEach-Object { $_.FullName })
    foreach ($requiredEntry in @('AndroidManifest.xml', 'classes.dex', 'resources.arsc')) {
        if ($entryNames -notcontains $requiredEntry) { throw "O APK nao contem o arquivo obrigatorio '$requiredEntry'." }
    }
} catch {
    throw "O arquivo gerado nao passou na verificacao de integridade do APK: $($_.Exception.Message)"
} finally {
    if ($apkArchive) { $apkArchive.Dispose() }
}

$aapt = Join-Path $sdkPath 'build-tools\35.0.0\aapt.exe'
if (-not (Test-Path -LiteralPath $aapt -PathType Leaf)) {
    $aapt = Get-ChildItem -LiteralPath (Join-Path $sdkPath 'build-tools') -Filter 'aapt.exe' -File -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $aapt) { throw 'O APK foi gerado, mas a ferramenta aapt nao foi encontrada para validar o identificador do pacote.' }
$badging = Invoke-CapturedProcess -FilePath $aapt -Arguments ('dump badging "' + $apk + '"')
if ($badging.ExitCode -ne 0) { throw "aapt nao conseguiu ler o APK: $($badging.Text)" }
if ($badging.Text -notmatch "(?m)^package: name='com\.projectivybridge\.labprobe'") {
    throw 'O APK foi gerado, mas o identificador interno nao corresponde a com.projectivybridge.labprobe.'
}

Write-Host ''
Write-Host ("APK validado ({0:N0} bytes):" -f $apkInfo.Length) -ForegroundColor Green
Write-Host $apk -ForegroundColor Green
