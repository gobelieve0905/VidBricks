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
$form = New-Object Windows.Forms.Form
$form.Text = 'Remotion Studio Agent'
$form.Icon = [Drawing.Icon]::new((Join-Path $PSScriptRoot 'Studio.ico'))
$form.ClientSize = New-Object Drawing.Size(670,510)
$form.AllowDrop = $true
$form.StartPosition = 'CenterScreen'
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI',10)
$panel = New-Object Windows.Forms.FlowLayoutPanel
$panel.Dock = 'Fill'
$panel.AutoScroll = $true
$panel.Padding = New-Object Windows.Forms.Padding(18)
$form.Controls.Add($panel)
function Label($text,$height){
  $l = New-Object Windows.Forms.Label
  $l.Text = $text
  $l.Size = New-Object Drawing.Size(615,$height)
  $panel.Controls.Add($l)
  return $l
}
function Button($text,$action){
  $b = New-Object Windows.Forms.Button
  $b.Text = $text
  $b.Size = New-Object Drawing.Size(146,36)
  $b.Add_Click($action)
  $panel.Controls.Add($b)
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
    $quotedDir = $dir -replace '(\\+)$', '$1$1'
    $p.StartInfo.Arguments = '"'+$workspace+'" '+$mode+' "'+$quotedDir+'"'
    $p.StartInfo.UseShellExecute = $false
    $p.StartInfo.RedirectStandardInput = $true
    $p.StartInfo.RedirectStandardOutput = $true
    $p.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
    $p.StartInfo.CreateNoWindow = $true
    [void]$p.Start()
    $workers[$dir] = @{process=$p;line=$p.StandardOutput.ReadLineAsync()}
    $status.Text = '正在准备工程…'
  } catch {$status.Text = $_.Exception.Message}
}
function Plugin($action){
  $msg = & $node $workspace plugin $action | ConvertFrom-Json
  if($msg.error){$status.Text=$msg.error;return}
  $status.Text = "$($msg.source) $($msg.version) · 在 Pi 终端输入 /login、/model，完成后刷新。"
}
$intro = Label '拖入工程文件夹、package.json 或 remotion-agent-project.json' 44
Button '打开工程' {Open-Project (Folder) 'open'}
Button '新建工程' {
  $save = New-Object Windows.Forms.SaveFileDialog
  $save.FileName = '我的视频工程'
  if($save.ShowDialog() -eq 'OK'){Open-Project $save.FileName 'new'}
}
[void](Label '可选 AI 与工具（不影响手动编辑）' 28)
Button 'Pi 终端' {Start-Process (Join-Path $PSScriptRoot 'studio-agent.cmd') -ArgumentList 'setup'}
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
  if($action -ne 'register'){Start-Process explorer.exe -ArgumentList ('/select,"'+$msg.directory+'"')}
}
Button 'ChatGPT / Codex' {ClientPlugin 'register'}
Button '导出 Claude 扩展' {ClientPlugin 'claude'}
Button '导出插件目录' {ClientPlugin 'export'}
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
 if($workers.Count -and [Windows.Forms.MessageBox]::Show('已保存所有草稿并停止 Studio？','退出','OKCancel') -ne 'OK'){$e.Cancel=$true;return}
 foreach($w in $workers.Values){$w.process.StandardInput.Close()}
})
$timer.Start()
[void]$form.ShowDialog()
