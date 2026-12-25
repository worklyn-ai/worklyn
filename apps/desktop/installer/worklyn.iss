; The installer for Windows (D234). Built by scripts/installer.mjs, which gives Version, From and To.
; For one person, in their own folder, so Windows never asks for an administrator.
[Setup]
AppId={{6B0E3F0B-7C1C-4E0C-9C0B-5D5B7E1A2F34}
AppName=Worklyn
AppVersion={#Version}
AppVerName=Worklyn {#Version}
AppPublisher=Worklyn
AppPublisherURL=https://github.com/worklyn-ai/worklyn
AppSupportURL=https://github.com/worklyn-ai/worklyn/issues
VersionInfoVersion={#NumericVersion}
VersionInfoProductTextVersion={#Version}
VersionInfoDescription=Worklyn Setup
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DefaultDirName={localappdata}\Programs\Worklyn
DisableWelcomePage=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
UsePreviousTasks=yes
; Worklyn is asked to quit below, so its server can finish its writes.
CloseApplications=no
WizardStyle=modern dynamic
WizardImageFile=welcome-*.png
WizardSmallImageFile=small-*.png
; The same in dark mode, or Setup shows its own.
WizardImageFileDynamicDark=welcome-*.png
WizardSmallImageFileDynamicDark=small-*.png
SetupIconFile={#From}\resources\app\assets\worklyn.ico
UninstallDisplayIcon={app}\Worklyn.exe
UninstallDisplayName=Worklyn
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
LZMANumBlockThreads=4
OutputDir={#To}
OutputBaseFilename=Worklyn-Setup-{#Version}

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"

[InstallDelete]
; The screens' file names change with every version.
Type: filesandordirs; Name: "{app}\resources\app"

[Files]
Source: "{#From}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Worklyn"; Filename: "{app}\Worklyn.exe"; AppUserModelID: "team.worklyn.desktop"
Name: "{userdesktop}\Worklyn"; Filename: "{app}\Worklyn.exe"; AppUserModelID: "team.worklyn.desktop"; Tasks: desktopicon

[Registry]
; "Open in the Worklyn app", on invite and worker links (D236).
Root: HKCU; Subkey: "Software\Classes\worklyn"; ValueType: string; ValueData: "URL:Worklyn"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\worklyn"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\worklyn\shell\open\command"; ValueType: string; ValueData: """{app}\Worklyn.exe"" ""%1"""

[Run]
Filename: "{app}\Worklyn.exe"; Description: "{cm:LaunchProgram,Worklyn}"; Flags: nowait postinstall skipifsilent

[Messages]
WelcomeLabel1=Welcome to Worklyn
WelcomeLabel2=A team of AI agents that builds software with you, on your own computer.%n%nThis installs Worklyn {#Version} for you. It needs no administrator, and your projects stay where they are.
WizardSelectTasks=Shortcut
SelectTasksDesc=Worklyn is always in the Start menu.
SelectTasksLabel2=Do you want it on your desktop too?
FinishedHeadingLabel=Worklyn is ready
FinishedLabel=Worklyn is installed. Open it from the Start menu.

[Code]
const
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';
  ApprovedKey = 'Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run';
  LoginItem = 'team.worklyn.desktop';

{ Windows does not let anyone write to a program that is open. }
function IsOpen(): Boolean;
var
  Stream: TFileStream;
begin
  Result := False;
  if not FileExists(ExpandConstant('{app}\Worklyn.exe')) then
    Exit;
  try
    Stream := TFileStream.Create(ExpandConstant('{app}\Worklyn.exe'), fmOpenReadWrite or fmShareExclusive);
    Stream.Free;
  except
    Result := True;
  end;
end;

{ Asks Worklyn to quit, and waits for its server to finish. }
function Quit(): Boolean;
var
  Code, Tries: Integer;
begin
  if IsOpen() then
    Exec(ExpandConstant('{app}\Worklyn.exe'), '--quit', '', SW_HIDE, ewNoWait, Code);
  Tries := 0;
  while IsOpen() and (Tries < 100) do
  begin
    Sleep(250);
    Tries := Tries + 1;
  end;
  Result := not IsOpen();
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not Quit() then
    Result := 'Worklyn is still open. Quit it from the icon near the clock, then try again.';
end;

function InitializeUninstall(): Boolean;
begin
  Result := Quit();
  if not Result then
    SuppressibleMsgBox('Worklyn is still open. Quit it from the icon near the clock, then try again.', mbError, MB_OK, IDOK);
end;

{ "Open when the computer starts" is set by the app itself. A Worklyn elsewhere keeps its own. }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Command: String;
begin
  if CurUninstallStep <> usPostUninstall then
    Exit;
  if RegQueryStringValue(HKCU, RunKey, LoginItem, Command) and
    (Pos(Lowercase(ExpandConstant('{app}\')), Lowercase(Command)) > 0) then
  begin
    RegDeleteValue(HKCU, RunKey, LoginItem);
    RegDeleteValue(HKCU, ApprovedKey, LoginItem);
  end;
end;
