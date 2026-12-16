#define AppName "Remotion Studio Agent"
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
AppPublisher=Remotion Studio Agent
DefaultDirName={localappdata}\Programs\Remotion Studio Agent
DefaultGroupName=Remotion Studio Agent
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

[Icons]
Name: "{autoprograms}\Remotion Studio Agent"; Filename: "{app}\Studio.vbs"; WorkingDir: "{app}"; IconFilename: "{app}\Studio.ico"
Name: "{autodesktop}\Remotion Studio Agent"; Filename: "{app}\Studio.vbs"; WorkingDir: "{app}"; IconFilename: "{app}\Studio.ico"

[Run]
Filename: "{app}\Studio.vbs"; Description: "启动 Remotion Studio Agent"; Flags: postinstall shellexec skipifsilent
