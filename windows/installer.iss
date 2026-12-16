#define AppName "VidBricks"
#ifndef VERSION
  #define VERSION "@VERSION@"
#endif
#ifndef SOURCE
  #define SOURCE "@SOURCE@"
#endif
#ifndef OUTPUT
  #define OUTPUT "@OUTPUT@"
#endif

[Setup]
AppId={{BBAE82F5-2EA1-496A-8870-2EBEFCDE6F45}
AppName={#AppName}
AppVersion={#VERSION}
AppPublisher={#AppName}
DefaultDirName={localappdata}\Programs\Remotion Studio Agent
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesInstallIn64BitMode=x64
ArchitecturesAllowed=x64
OutputDir={#OUTPUT}
OutputBaseFilename=Studio-{#VERSION}-win-x64-Setup
SetupIconFile={#SOURCE}\Studio.ico
UninstallDisplayIcon={app}\Studio.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=yes
Uninstallable=yes

[Files]
Source: "{#SOURCE}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
Type: files; Name: "{autoprograms}\Remotion Studio Agent.lnk"; Check: IsStudioUpgrade
Type: files; Name: "{autodesktop}\Remotion Studio Agent.lnk"; Check: IsStudioUpgrade

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\Studio.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Studio.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\Studio.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Studio.ico"

[Run]
Filename: "{app}\Studio.exe"; Description: "启动 {#AppName}"; Flags: postinstall nowait skipifsilent

[Code]
function IsStudioUpgrade: Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\Studio.exe'));
end;
