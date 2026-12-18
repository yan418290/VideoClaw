$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

function Show-Error($title, $message) {
    [void][System.Windows.Forms.MessageBox]::Show($message, $title, [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
}

$root = $PSScriptRoot
$proj = Join-Path $root 'video-claw\video-claw'
$backend = Join-Path $proj 'backend'
$frontend = Join-Path $proj 'frontend'
$startedPids = @()
# 前端端口：避开其他项目（如 we-video）默认占用的 3000
$frontendPort = 3101

# 启动日志：便于排查启动失败或仍显示旧页面的问题
$logFile = Join-Path $env:TEMP 'videoclaw-launch.log'
function Write-Log($message) {
    try { Add-Content -Path $logFile -Value ((Get-Date).ToString('HH:mm:ss') + '  ' + $message) -Encoding UTF8 } catch { }
}
try { Set-Content -Path $logFile -Value '' -Encoding UTF8 } catch { }
Write-Log 'launch.ps1 开始执行'

function Stop-All {
    $ErrorActionPreference = 'SilentlyContinue'
    foreach ($processId in $startedPids) {
        & taskkill /PID $processId /T /F *> $null
    }
}

function Test-PortOpen($port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $result = $client.BeginConnect('127.0.0.1', $port, $null, $null)
        if (-not $result.AsyncWaitHandle.WaitOne(300)) { return $false }
        $client.EndConnect($result)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

# 结束占用指定端口的本项目进程（仅允许 node / python 等运行时），避免复用旧服务导致展示旧页面
function Stop-PortOwner($port, [string[]]$allowedNames) {
    $connections = & netstat -ano | Select-String -Pattern (":$port\s") | Select-String -Pattern 'LISTENING'
    foreach ($line in $connections) {
        $parts = ($line.ToString().Trim() -split '\s+')
        $ownerPid = $parts[-1]
        if (-not $ownerPid -or $ownerPid -eq '0') { continue }
        $proc = Get-Process -Id ([int]$ownerPid) -ErrorAction SilentlyContinue
        if (-not $proc) { continue }
        if ($allowedNames -contains $proc.ProcessName.ToLower()) {
            # 进程可能在检测与结束之间自行退出，taskkill 报“没有找到进程”不应中断启动
            $previousErrorAction = $ErrorActionPreference
            $ErrorActionPreference = 'SilentlyContinue'
            try {
                & taskkill /PID $ownerPid /T /F 2>&1 | Out-Null
            } finally {
                $ErrorActionPreference = $previousErrorAction
            }
        } else {
            throw ("端口 {0} 被 {1} (PID {2}) 占用，请先关闭该程序。" -f $port, $proc.ProcessName, $ownerPid)
        }
    }
}

function Wait-PortFree($port, $timeoutSeconds = 20) {
    for ($i = 0; $i -lt ($timeoutSeconds * 2); $i++) {
        if (-not (Test-PortOpen $port)) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

try {
    if (-not (Test-Path $proj)) { throw ('未找到项目目录: ' + $proj) }
    if (-not (Test-Path (Join-Path $frontend 'node_modules'))) { throw '前端依赖未安装，请先运行 video-claw\video-claw\install.bat' }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '未找到 Node.js，请先安装 Node.js 18+' }

    # 没有生产构建、或源码比构建产物新时，先重新构建，确保打开的是最新页面
    $buildIdFile = Join-Path $frontend '.next\BUILD_ID'
    $needBuild = -not (Test-Path $buildIdFile)
    if (-not $needBuild) {
        $buildTime = (Get-Item $buildIdFile).LastWriteTime
        $sourceDirs = @('app', 'components', 'lib', 'public') | ForEach-Object { Join-Path $frontend $_ } | Where-Object { Test-Path $_ }
        $sourceFiles = @(
            'middleware.ts', 'next.config.js', 'next.config.mjs', 'next.config.ts',
            'package.json', 'postcss.config.js', 'postcss.config.mjs', 'tailwind.config.js', 'tailwind.config.ts', 'tsconfig.json'
        ) | ForEach-Object { Join-Path $frontend $_ } | Where-Object { Test-Path $_ }
        $newestSource = @(
            Get-ChildItem -Path $sourceDirs -Recurse -File -ErrorAction SilentlyContinue |
                Where-Object { $_.FullName -notmatch '\\node_modules\\' -and $_.FullName -notmatch '\\\.next\\' }
            $sourceFiles | ForEach-Object { Get-Item $_ -ErrorAction SilentlyContinue }
        ) | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($newestSource -and $newestSource.LastWriteTime -gt $buildTime) { $needBuild = $true }
    }
    Write-Log ('needBuild=' + $needBuild)
    if ($needBuild) {
        Write-Log '开始前端生产构建'
        $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
        if (-not $npm) { $npm = 'npm.cmd' }
        $buildLog = Join-Path $env:TEMP 'videoclaw-frontend-build.log'
        $buildErrLog = Join-Path $env:TEMP 'videoclaw-frontend-build.err.log'
        $build = Start-Process -FilePath $npm -ArgumentList 'run', 'build' -WorkingDirectory $frontend -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $buildLog -RedirectStandardError $buildErrLog
        if ($build.ExitCode -ne 0) { throw ('前端生产构建失败，请查看日志: ' + $buildLog) }
        Write-Log '前端生产构建完成'
    }
    $buildId = if (Test-Path $buildIdFile) { (Get-Content $buildIdFile -Raw).Trim() } else { [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }

    $backendProcess = $null
    $frontendProcess = $null
    $backendReady = $false
    $frontendReady = $false

    # 关闭残留的旧服务，避免旧进程继续提供旧页面/旧接口
    if (Test-PortOpen $frontendPort) {
        Write-Log ('清理端口 ' + $frontendPort + ' 上的旧进程')
        Stop-PortOwner $frontendPort @('node')
        if (-not (Wait-PortFree $frontendPort)) { throw ('端口 ' + $frontendPort + ' 被占用且无法释放，请手动结束占用进程后重试') }
        Write-Log ('端口 ' + $frontendPort + ' 已释放')
    }
    if (Test-PortOpen 8000) {
        Write-Log '清理端口 8000 上的旧进程'
        Stop-PortOwner 8000 @('python', 'pythonw', 'python3', 'uv', 'node')
        if (-not (Wait-PortFree 8000)) { throw '端口 8000 被占用且无法释放，请手动结束占用进程后重试' }
        Write-Log '端口 8000 已释放'
    }

    # 启动后端（隐藏窗口，日志落盘便于排障）
    $backendOutLog = Join-Path $env:TEMP 'videoclaw-backend.log'
    $backendErrLog = Join-Path $env:TEMP 'videoclaw-backend.err.log'
    $backendPrefix = @()
    $venvPython = Join-Path $backend '.venv\Scripts\python.exe'
    if (Test-Path $venvPython) {
        $backendExe = $venvPython
    } elseif (Get-Command uv -ErrorAction SilentlyContinue) {
        $backendExe = (Get-Command uv).Source
        $backendPrefix = @('run', 'python')
    } else {
        $backendExe = 'python'
    }
    # 关键依赖预检：缺 fastapi/uvicorn 时直接报出可操作提示，而不是启动后一闪而过
    # 注意：PS5.1 会剥掉双引号内层再传给原生程序，-c 代码必须用单引号包字符串；
    # 且 Stop + 2>&1 下任何 stderr 输出都会变成终止异常，预检期间临时降为 Continue
    Write-Log '校验后端依赖 (fastapi/uvicorn)'
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $checkOutput = & $backendExe @($backendPrefix + @('-c', "import fastapi, uvicorn; print('ok')")) 2>&1
    } finally {
        $ErrorActionPreference = $previousEap
    }
    if ($LASTEXITCODE -ne 0) {
        $detail = (@($checkOutput) | Select-Object -Last 5) -join ' | '
        throw ('后端依赖缺失（fastapi/uvicorn 导入失败）: ' + $detail + ' —— 请先运行 video-claw\video-claw\install.bat 或在 backend 目录执行 uv sync')
    }
    Write-Log '后端依赖校验通过'
    $backendProcess = Start-Process -FilePath $backendExe -ArgumentList ($backendPrefix + @('api_server.py')) -WorkingDirectory $backend -WindowStyle Hidden -PassThru -RedirectStandardOutput $backendOutLog -RedirectStandardError $backendErrLog
    $startedPids += $backendProcess.Id

    # 启动前端（隐藏窗口），始终从最新构建启动
    $frontendProcess = Start-Process -FilePath 'node' -ArgumentList 'node_modules\next\dist\bin\next', 'start', '-p', $frontendPort -WorkingDirectory $frontend -WindowStyle Hidden -PassThru
    $startedPids += $frontendProcess.Id
    Write-Log ('后端 PID=' + $backendProcess.Id + ' 前端 PID=' + $frontendProcess.Id + ' buildId=' + $buildId)

    # 等待前后端就绪
    for ($i = 0; $i -lt 180; $i++) {
        if (-not $frontendReady) {
            try {
                $resp = Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $frontendPort) -TimeoutSec 2
                if ($resp.StatusCode -ge 200) { $frontendReady = $true }
            } catch { }
        }
        if (-not $backendReady) {
            try {
                Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2 | Out-Null
                $backendReady = $true
            } catch { }
        }
        if ($backendProcess -and $backendProcess.HasExited) { throw ('后端服务启动失败，请查看日志: ' + $backendErrLog) }
        if ($frontendProcess -and $frontendProcess.HasExited) { throw ('前端服务启动失败，请检查端口 ' + $frontendPort + ' 是否被占用') }
        if ($frontendReady -and $backendReady) { break }
        Start-Sleep -Seconds 1
    }
    if (-not ($frontendReady -and $backendReady)) { throw '服务启动超时，请检查后端与前端日志' }

    # 确认前端端口由本次启动的进程提供，防止旧进程继续响应旧页面
    $listenerPid = (Get-NetTCPConnection -LocalPort $frontendPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
    if ($listenerPid -and $listenerPid -ne $frontendProcess.Id) { throw ('端口 ' + $frontendPort + ' 仍被旧进程占用 (PID ' + $listenerPid + ')，请重试') }
    Write-Log ('服务就绪，端口 ' + $frontendPort + ' 归属 PID=' + $listenerPid)

    # 用 Edge/Chrome 的应用模式打开页面；窗口关闭后立即返回，随后停止所有服务
    $browser = @(
        'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
        'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $browser) {
        $browser = @(
            'C:\Program Files\Google\Chrome\Application\chrome.exe',
            'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
            (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
        ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    }

    if ($browser) {
        $profileDir = Join-Path $env:TEMP 'HeihuAIBrowser'
        # 关闭仍占用本项目浏览器配置的旧窗口，避免复用旧页面
        Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains('HeihuAIBrowser') } |
            ForEach-Object {
                $previousErrorAction = $ErrorActionPreference
                $ErrorActionPreference = 'SilentlyContinue'
                try { & taskkill /PID $_.ProcessId /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $previousErrorAction }
            }
        # 清理浏览器缓存目录，避免旧页面被缓存；保留 Local Storage / Cookie
        foreach ($cacheDir in @('Default\Cache', 'Default\Code Cache', 'Default\GPUCache', 'Default\Service Worker\CacheStorage', 'Default\DawnCache', 'ShaderCache')) {
            $cachePath = Join-Path $profileDir $cacheDir
            if (Test-Path $cachePath) { Remove-Item -Recurse -Force $cachePath -ErrorAction SilentlyContinue }
        }
        $quote = [char]34
        $launchUrl = 'http://localhost:' + $frontendPort + '/?_v=' + $buildId
        Start-Process -FilePath $browser -ArgumentList ('--app=' + $launchUrl), ('--user-data-dir=' + $quote + $profileDir + $quote), '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disk-cache-size=1' -Wait
    } else {
        Start-Process ('http://localhost:' + $frontendPort + '/?_v=' + $buildId)
        [void][System.Windows.Forms.MessageBox]::Show('页面已在默认浏览器打开。关闭页面后点击“确定”以停止所有服务。', '黑虎AI创作台', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
    }
} catch {
    Write-Log ('ERROR: ' + $_.Exception.Message)
    Write-Log ($_.ScriptStackTrace)
    Show-Error '启动失败' $_.Exception.Message
} finally {
    Stop-All
    Start-Sleep -Milliseconds 500
}
