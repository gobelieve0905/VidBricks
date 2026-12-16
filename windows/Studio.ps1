param([string]$InspectProject)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
$workspace = Join-Path $PSScriptRoot 'workspace.mjs'
if (!(Test-Path -LiteralPath $node -PathType Leaf) -or !(Test-Path -LiteralPath $workspace -PathType Leaf)) {
  throw '请先完整解压 Windows ZIP，再从解压目录运行 Studio.cmd。'
}
if ($InspectProject) {
  & $node $workspace inspect $InspectProject
  exit $LASTEXITCODE
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$script:workers = @{}
$script:settingsPath = Join-Path $env:APPDATA 'Remotion Studio Agent\settings.json'
$script:settings = @{autoUpdate=$false;recent=@()}
if(Test-Path $script:settingsPath){try{$saved=Get-Content $script:settingsPath -Raw -Encoding UTF8|ConvertFrom-Json;$script:settings.autoUpdate=[bool]$saved.autoUpdate;$script:settings.recent=@($saved.recent)}catch{}}
function Save-Settings {
  $parent=Split-Path $script:settingsPath -Parent
  New-Item -ItemType Directory -Force $parent|Out-Null
  $script:settings|ConvertTo-Json -Depth 5|Set-Content $script:settingsPath -Encoding UTF8
}
$form = New-Object Windows.Forms.Form
$form.Text = 'Remotion Studio Agent'
$form.Icon = [Drawing.Icon]::new((Join-Path $PSScriptRoot 'Studio.ico'))
$form.ClientSize = New-Object Drawing.Size(760,570)
$form.MinimumSize = New-Object Drawing.Size(700,520)
$form.AllowDrop = $true
$form.StartPosition = 'CenterScreen'
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI',10)
$panel = New-Object Windows.Forms.FlowLayoutPanel
$panel.Dock = 'Fill'
$panel.AutoScroll = $true
$panel.WrapContents = $false
$panel.FlowDirection = 'TopDown'
$panel.Padding = New-Object Windows.Forms.Padding(22)
$form.Controls.Add($panel)
function Label($text,$height){
  $l = New-Object Windows.Forms.Label
  $l.Text = $text
  $l.Size = New-Object Drawing.Size(680,$height)
  $panel.Controls.Add($l)
  return $l
}
function Button($text,$action){
  $b = New-Object Windows.Forms.Button
  $b.Text = $text
  $b.Size = New-Object Drawing.Size(160,38)
  $b.Margin = New-Object Windows.Forms.Padding(4,4,8,4)
  $b.Add_Click($action)
  $panel.Controls.Add($b)
}
function Heading($text){
  $l=Label $text 30
  $l.Font=New-Object Drawing.Font('Microsoft YaHei UI',11,[Drawing.FontStyle]::Bold)
}
function Save-Recent($dir){
  $script:settings.recent=@($dir)+@($script:settings.recent|Where-Object{$_ -ne $dir}|Select-Object -First 11)
  Save-Settings
}
function Check-Update([bool]$automatic=$false){
  try {
    $release=Invoke-RestMethod -Uri 'https://api.github.com/repos/gobelieve0905/remotion-studio-agent/releases/latest' -Headers @{Accept='application/vnd.github+json';'User-Agent'='Remotion-Studio-Agent'} -TimeoutSec 12
    $current=(Get-Content (Join-Path $PSScriptRoot 'agent\package.json') -Raw -Encoding UTF8|ConvertFrom-Json).version
    if([version]($release.tag_name.TrimStart('v')) -le [version]$current){$status.Text="当前已是最新版 v$current。";return}
    $asset=$release.assets|Where-Object{$_.name -match 'win-x64-Setup\.exe$'}|Select-Object -First 1
    if(!$asset){throw '最新版 Release 中没有 Windows 安装程序。'}
    if($workers.Count -gt 0){$status.Text='请先停止正在运行的工程，再安装更新。';return}
    if(!$automatic -and [Windows.Forms.MessageBox]::Show("发现版本 $($release.tag_name)，现在下载并安装？",'发现更新','YesNo') -ne 'Yes') {return}
    $status.Text="正在下载 $($release.tag_name)…"
    $download=Join-Path $env:TEMP $asset.name
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $download -TimeoutSec 300
    if($asset.digest -and $asset.digest -match '^sha256:(.+)$'){
      $actual=(Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash.ToLowerInvariant()
      if($actual -ne $Matches[1].ToLowerInvariant()){Remove-Item $download -Force;throw '安装包 SHA-256 校验失败。'}
    }else{Remove-Item $download -Force;throw 'Release 没有提供安装包 SHA-256。'}
    $process=Start-Process -FilePath $download -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -PassThru
    $status.Text='更新安装程序已启动，应用将关闭以完成覆盖安装。'
    $form.BeginInvoke([Action]{$form.Close()})|Out-Null
  } catch {$status.Text="检查更新失败：$($_.Exception.Message)"}
}
function Folder {
  $p = New-Object Windows.Forms.FolderBrowserDialog
  if($p.ShowDialog() -eq 'OK'){return $p.SelectedPath}
}
function Open-Project($dir,$mode){
  if(!$dir){return}
  try {
    if(Test-Path -LiteralPath $dir -PathType Leaf){
      if((Split-Path $dir -Leaf) -notin 'package.json','remotion-agent-project.json'){throw '请拖入工程目录或工程清单'}
      $dir = Split-Path $dir -Parent
    }
    if($workers.ContainsKey($dir)){return}
    if($mode -eq 'open'){
      $plan = & $node $workspace inspect $dir | ConvertFrom-Json
      if($plan.error){throw $plan.error}
      if($plan.pick){throw '未找到入口，请检查工程清单中的 entry'}
      if($plan.install){$mode = 'install'}
      if([Windows.Forms.MessageBox]::Show("将运行工程代码并在需要时安装依赖。只打开可信工程：`n$dir",'打开工程','OKCancel') -ne 'OK'){return}
    }
    $p = New-Object Diagnostics.Process
    $p.StartInfo.FileName = $node
    # Double trailing backslashes before the closing quote (including drive roots).
    $quotedDir = $dir -replace '(\+)$', '$1$1'
    $p.StartInfo.Arguments = '"'+$workspace+'" '+$mode+' "'+$quotedDir+'"'
    $p.StartInfo.UseShellExecute = $false
    $p.StartInfo.RedirectStandardInput = $true
    $p.StartInfo.RedirectStandardOutput = $true
    $p.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
    $p.StartInfo.CreateNoWindow = $true
    [void]$p.Start()
    $workers[$dir] = @{process=$p;line=$p.StandardOutput.ReadLineAsync()}
    Save-Recent $dir
    $status.Text = '正在准备工程…'
  } catch {$status.Text = $_.Exception.Message}
}
function Plugin($action){
  $msg = & $node $workspace plugin $action | ConvertFrom-Json
  if($msg.error){$status.Text=$msg.error;return}
  $status.Text = "$($msg.source) $($msg.version) · 在 Pi 终端输入 /login、/model，完成后刷新。"
}
$intro = Label 'Remotion Studio Agent' 38
$intro.Font=New-Object Drawing.Font('Microsoft YaHei UI',20,[Drawing.FontStyle]::Bold)
[void](Label '新建、打开并精修视频工程。无需安装或登录任何 AI 客户端。' 34)
Button '新建工程' {
  $save = New-Object Windows.Forms.SaveFileDialog
  $save.FileName = '我的视频工程'
  if($save.ShowDialog() -eq 'OK'){Open-Project $save.FileName 'new'}
}
Button '打开工程' {Open-Project (Folder) 'open'}
Heading '最近使用'
$recentPanel=New-Object Windows.Forms.FlowLayoutPanel
$recentPanel.Size=New-Object Drawing.Size(680,190);$recentPanel.AutoScroll=$true;$recentPanel.FlowDirection='TopDown';$recentPanel.WrapContents=$false
$panel.Controls.Add($recentPanel)
foreach($dir in @($script:settings.recent)){
  if(!(Test-Path -LiteralPath $dir)){continue}
  $b=New-Object Windows.Forms.Button;$b.Text=(Split-Path $dir -Leaf)+"`n$dir";$b.TextAlign='MiddleLeft';$b.Size=New-Object Drawing.Size(650,48)
  $b.Add_Click({$selected=$this.Tag;Open-Project $selected 'open'}.GetNewClosure())
  $b.Tag=$dir;$recentPanel.Controls.Add($b)
}
Heading '更新'
$autoUpdate=New-Object Windows.Forms.CheckBox;$autoUpdate.Text='自动检查并安装 GitHub 上的稳定版更新';$autoUpdate.AutoSize=$true;$autoUpdate.Checked=!!$script:settings.autoUpdate
$autoUpdate.Add_CheckedChanged({$script:settings.autoUpdate=$autoUpdate.Checked;Save-Settings;if($autoUpdate.Checked){Check-Update $true}})
$panel.Controls.Add($autoUpdate)
Button '检查更新' {Check-Update $false}
$updateTimer=New-Object Windows.Forms.Timer;$updateTimer.Interval=86400000;$updateTimer.Add_Tick({if($autoUpdate.Checked){Check-Update $true}});$updateTimer.Start()
if($autoUpdate.Checked){$form.Add_Shown({Check-Update $true})}
Heading 'AI 与工具（可选）'
[void](Label '手动新建、编辑、保存和导出无需 Pi、Codex、Claude 或模型账号。' 30)
Button '打开 Pi 终端' {Start-Process (Join-Path $PSScriptRoot 'studio-agent.cmd') -ArgumentList 'setup'}
Button '接入教程' {Start-Process notepad.exe -ArgumentList ('"'+$PSScriptRoot+'\agent\CHATGPT.md"')}
Button '检测 Pi' {Plugin 'status'}
Button '安装 Pi' {Plugin 'install'}
Button '启用 Pi 插件' {Plugin 'enable'}
Button '禁用 Pi 插件' {Plugin 'disable'}
Button '更新 Pi 插件' {Plugin 'update'}
Button '卸载 Pi 插件' {Plugin 'uninstall'}
function ClientPlugin($action){
  $msg = & $node $workspace clients $action | ConvertFrom-Json
  if($msg.error){$status.Text=$msg.error;return}
  $status.Text=$msg.message
  if($msg.clipboard){Set-Clipboard -Value $msg.clipboard}
  if($msg.directory){Start-Process explorer.exe -ArgumentList ('/select,"'+$msg.directory+'"')}
}
Button '复制 GitHub 市场地址' {ClientPlugin 'marketplace'}
Button '导出 Codex 插件 ZIP' {ClientPlugin 'codex'}
Button '复制 Codex MCP 配置' {ClientPlugin 'mcp'}
Button '导出 Claude 扩展' {ClientPlugin 'claude'}
Button '复制应用 MCP 配置' {
  Set-Clipboard -Value (@{mcpServers=@{studio=@{command=$node;args=@("$PSScriptRoot\agent\bin.mjs",'mcp','--app','--stdio')}}}|ConvertTo-Json -Depth 5)
}
Button '复制 Pi 扩展路径' {Set-Clipboard -Value "$PSScriptRoot\agent\src\studio-extension.mjs"}
Button '打开 Skill 目录' {Invoke-Item "$PSScriptRoot\agent\skills"}
$status = Label '无需配置 AI 即可手动编辑。' 82
foreach($control in @($form,$panel,$intro,$status)){
  $control.AllowDrop=$true
  $control.Add_DragEnter({param($sender,$e) if($e.Data.GetDataPresent('FileDrop')){$e.Effect='Copy'}})
  $control.Add_DragDrop({param($sender,$e) $files=$e.Data.GetData('FileDrop');if($files.Length -eq 1){Open-Project $files[0] 'open'}})
}
$timer = New-Object Windows.Forms.Timer
$timer.Interval=200
$timer.Add_Tick({
 foreach($dir in @($workers.Keys)){
  $w=$workers[$dir]
  if(!$w.line.IsCompleted){continue}
  $line=$w.line.Result
  if($null -eq $line){$workers.Remove($dir);$w.process.Dispose();continue}
  $w.line=$w.process.StandardOutput.ReadLineAsync()
  $msg=$line|ConvertFrom-Json
  if($msg.ready -match '^http://localhost:\d+/[\w-]*#remotion-agent=[a-f0-9]{64}$'){Start-Process $msg.ready;$status.Text='Studio 已打开，请在关闭前保存草稿。'}
  elseif($msg.progress){$status.Text=$msg.progress}
  elseif($msg.error){$status.Text=$msg.error}
 }
})
$form.Add_FormClosing({param($sender,$e)
 $timer.Stop();$updateTimer.Stop()
 if($workers.Count -and [Windows.Forms.MessageBox]::Show('已保存所有草稿并停止 Studio？','退出','OKCancel') -ne 'OK'){$e.Cancel=$true;return}
 foreach($w in $workers.Values){$w.process.StandardInput.Close()}
})
$timer.Start()
[void]$form.ShowDialog()
