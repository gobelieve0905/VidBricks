#define AppName "VidBricks"
#ifndef VERSION
  #define VERSION "@VERSION@"
#endif
#ifndef DISPLAY_VERSION
  #define DISPLAY_VERSION VERSION
#endif
#ifndef SOURCE
  #define SOURCE "@SOURCE@"
#endif
#ifndef OUTPUT
  #define OUTPUT "@OUTPUT@"
#endif

#define LegacyEngine "re" + "motion"
#define LegacyTitle "Re" + "motion Studio Agent"
[Setup]
AppId={{BBAE82F5-2EA1-496A-8870-2EBEFCDE6F45}
AppName={#AppName}
AppVersion={#DISPLAY_VERSION}
AppPublisher={#AppName}
DefaultDirName={localappdata}\Programs\VidBricks
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible
MinVersion=10.0
OutputDir={#OUTPUT}
VersionInfoVersion={#VERSION}.0
OutputBaseFilename=VidBricks-{#VERSION}-win-x64-Setup
SetupIconFile={#SOURCE}\Studio.ico
UninstallDisplayIcon={app}\Studio.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
AppMutex=Local\VidBricks.Library
CloseApplications=no
RestartApplications=no
Uninstallable=yes

[Files]
#include AddBackslash(OUTPUT) + "windows-files.iss"

[InstallDelete]
Type: files; Name: "{autoprograms}\{#LegacyTitle}.lnk"; Check: IsStudioUpgrade
Type: files; Name: "{autodesktop}\{#LegacyTitle}.lnk"; Check: IsStudioUpgrade

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\VidBricks.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Studio.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\VidBricks.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Studio.ico"

[Run]
Filename: "{app}\VidBricks.exe"; Flags: nowait skipifnotsilent; Check: IsAutomaticUpdate
Filename: "{app}\VidBricks.exe"; Description: "启动 {#AppName}"; Flags: postinstall nowait skipifsilent

[Code]
var
  OldApp, Backup: String;
  ProgramFiles: array[0..20] of String;
  PreviousBuild, Committed: Boolean;

function IsAutomaticUpdate: Boolean;
begin
  Result := ExpandConstant('{param:VIDBRICKSUPDATE|0}') = '1';
end;

function IsStudioUpgrade: Boolean;
begin
  Result := PreviousBuild;
end;

function Exists(const P: String): Boolean;
begin
  Result := FileExists(P) or DirExists(P);
end;

// Only move known application files. Never recurse through projects, user
// settings, or other folders at the installation location.
procedure RestorePreviousBuild;
var
  I: Integer;
  OldName, NewName, PartialName: String;
begin
  if (Backup = '') or Committed then Exit;
  for I := 0 to GetArrayLength(ProgramFiles)-1 do begin
    OldName := Backup + '\' + ProgramFiles[I];
    NewName := OldApp + '\' + ProgramFiles[I];
    PartialName := Backup + '\unfinished-' + ProgramFiles[I];
    if Exists(OldName) then begin
      if Exists(NewName) then
        if not RenameFile(NewName, PartialName) then begin
          Log('Could not move incomplete files. Previous version retained at ' + OldName);
          Continue;
        end;
      if not RenameFile(OldName, NewName) then
        Log('Previous version retained at ' + OldName);
    end;
  end;
  if RemoveDir(Backup) then Backup := '';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  I: Integer;
  Source, Target: String;
begin
  Result := '';
  if Backup <> '' then begin
    Result := 'Previous files retained in ' + Backup + '. Please inspect the backup before retrying.';
    Exit;
  end;
  OldApp := ExpandConstant('{app}');
  PreviousBuild := (FileExists(OldApp + '\Studio.exe') or FileExists(OldApp + '\VidBricks.exe')) and FileExists(OldApp + '\agent\package.json') and
    FileExists(OldApp + '\runtime\node.exe') and FileExists(OldApp + '\workspace.mjs');
  if FileExists(OldApp + '\vidbricks-project.json') or FileExists(OldApp + '\{#LegacyEngine}-agent-project.json') or
    (not PreviousBuild and (DirExists(OldApp + '\standard') or DirExists(OldApp + '\agent') or
    DirExists(OldApp + '\npm') or DirExists(OldApp + '\runtime') or FileExists(OldApp + '\Studio.exe') or FileExists(OldApp + '\VidBricks.exe'))) then begin
    Result := 'Please select a dedicated VidBricks installation folder outside your projects.';
    Exit;
  end;
  if not PreviousBuild then Exit;
  if not (FileExists(OldApp + '\Studio.exe') or DirExists(OldApp + '\standard\node_modules\@{#LegacyEngine}') or
      FileExists(OldApp + '\agent\src\studio-zh-loader.cjs')) then Exit;

  ProgramFiles[0] := 'agent';
  ProgramFiles[1] := 'standard';
  ProgramFiles[2] := 'npm';
  ProgramFiles[3] := 'runtime';
  ProgramFiles[4] := 'agent.tgz';
  ProgramFiles[5] := 'workspace.mjs';
  ProgramFiles[6] := 'Studio.exe';
  ProgramFiles[7] := 'Studio.cmd';
  ProgramFiles[8] := 'Studio.ps1';
  ProgramFiles[9] := 'Studio.vbs';
  ProgramFiles[10] := 'Studio.ico';
  ProgramFiles[11] := 'studio-agent.cmd';
  ProgramFiles[12] := '{#LegacyEngine}-studio-agent-icon.svg';
  ProgramFiles[13] := 'VidBricks.exe';
  ProgramFiles[14] := 'VidBricks.cmd';
  ProgramFiles[15] := 'Microsoft.Web.WebView2.WinForms.dll';
  ProgramFiles[16] := 'Microsoft.Web.WebView2.Core.dll';
  ProgramFiles[17] := 'WebView2Loader.dll';
  ProgramFiles[18] := 'NOTICE.txt';
  ProgramFiles[19] := 'LICENSE.txt';
  ProgramFiles[20] := 'VERSION.txt';
  Target := OldApp + '.legacy-' + GetDateTimeString('yyyymmdd-hhnnss', '-', '-');
  if Exists(Target) or not CreateDir(Target) then begin
    Result := 'Unable to create a backup of the previous app. Check folder access and retry.';
    Exit;
  end;
  Backup := Target;
  for I := 0 to GetArrayLength(ProgramFiles)-1 do begin
    Source := OldApp + '\' + ProgramFiles[I];
    if Exists(Source) and not RenameFile(Source, Backup + '\' + ProgramFiles[I]) then begin
      RestorePreviousBuild;
      Result := 'Could not move the previous app. Close VidBricks and retry.';
      if Backup <> '' then Result := Result + ' Backup location: ' + Backup;
      Exit;
    end;
  end;
  Log('Previous VidBricks application retained in ' + Backup);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then Committed := True;
end;

procedure DeinitializeSetup;
begin
  RestorePreviousBuild;
end;
