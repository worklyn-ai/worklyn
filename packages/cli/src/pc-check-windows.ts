/**
 * Windows asks who is there (D251): with Windows Hello (PIN, face, fingerprint) where it is set
 * up, else with its own password window. The password is only in this short-lived program, which
 * hands it to Windows to check, wipes it, and answers with one word.
 */
export const WINDOWS_CHECK = String.raw`
$ErrorActionPreference = 'Stop'
$why = 'Worklyn wants to be sure it is you before a password is reset.'
function Say($word) { [Console]::Out.WriteLine("worklyn-check:$word"); exit 0 }

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $verifier = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $can = [Windows.Security.Credentials.UI.UserConsentVerifierAvailability, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $did = [Windows.Security.Credentials.UI.UserConsentVerificationResult, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*1'
  } | Select-Object -First 1
  function Wait-For($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $task.Wait()
    $task.Result
  }
  if ((Wait-For ($verifier::CheckAvailabilityAsync()) $can) -eq 'Available') {
    $result = Wait-For ($verifier::RequestVerificationAsync($why)) $did
    if ($result -eq 'Verified') { Say 'yes' }
    if ($result -eq 'Canceled' -or $result -eq 'RetriesExhausted') { Say 'no' }
  }
} catch { }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

public static class WorklynCheck {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Info { public int size; public IntPtr parent; public string message; public string caption; public IntPtr banner; }

  [DllImport("credui.dll", CharSet = CharSet.Unicode)]
  static extern int CredUIPromptForWindowsCredentialsW(ref Info info, int error, ref uint package, IntPtr inBuffer, uint inSize, out IntPtr outBuffer, out uint outSize, ref bool save, int flags);
  [DllImport("credui.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredUnPackAuthenticationBufferW(int flags, IntPtr buffer, uint size, StringBuilder user, ref int userMax, StringBuilder domain, ref int domainMax, IntPtr password, ref int passwordMax);
  [DllImport("credui.dll", CharSet = CharSet.Unicode)]
  static extern int CredUIParseUserNameW(string full, StringBuilder user, int userMax, StringBuilder domain, int domainMax);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool LogonUserW(string user, string domain, IntPtr password, int type, int provider, out IntPtr token);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern void RtlZeroMemory(IntPtr at, UIntPtr size);
  [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr at);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

  const int WrongPassword = 1326, NoPassword = 1327, Cancelled = 1223;

  static void Wipe(IntPtr at, int bytes) { RtlZeroMemory(at, new UIntPtr((uint)bytes)); }

  // Only the person this program runs as: another account on this computer is not enough.
  static bool IsMe(string user, string domain, IntPtr password, out int error) {
    IntPtr token;
    error = 0;
    if (!LogonUserW(user, domain, password, 2, 0, out token)) { error = Marshal.GetLastWin32Error(); return false; }
    try {
      using (var they = new WindowsIdentity(token))
      using (var me = WindowsIdentity.GetCurrent()) return they.User.Equals(me.User);
    } finally { CloseHandle(token); }
  }

  static bool HasNoPassword() {
    if (!string.Equals(Environment.UserDomainName, Environment.MachineName, StringComparison.OrdinalIgnoreCase)) return false;
    IntPtr empty = Marshal.StringToHGlobalUni("");
    try {
      int error;
      return IsMe(Environment.UserName, ".", empty, out error) || error == NoPassword;
    } finally { Marshal.FreeHGlobal(empty); }
  }

  public static string Ask(string message) {
    if (HasNoPassword()) return "none";
    int error = 0;
    for (int turn = 0; turn < 3; turn++) {
      var info = new Info { parent = GetForegroundWindow(), message = message, caption = "Worklyn" };
      info.size = Marshal.SizeOf(info);
      uint package = 0, size;
      IntPtr buffer;
      bool save = false;
      // 0x200: only the person signed in to Windows.
      int shown = CredUIPromptForWindowsCredentialsW(ref info, error, ref package, IntPtr.Zero, 0, out buffer, out size, ref save, 0x200);
      if (shown == Cancelled) return "no";
      if (shown != 0) return "unable";
      const int Max = 1024;
      IntPtr password = Marshal.AllocHGlobal(Max * 2);
      try {
        var full = new StringBuilder(Max);
        var part = new StringBuilder(Max);
        int fullMax = Max, partMax = Max, passwordMax = Max;
        bool read = CredUnPackAuthenticationBufferW(1, buffer, size, full, ref fullMax, part, ref partMax, password, ref passwordMax);
        if (!read) return "unable";
        var user = new StringBuilder(Max);
        var domain = new StringBuilder(Max);
        if (CredUIParseUserNameW(full.ToString(), user, Max, domain, Max) != 0) { user.Clear().Append(full); domain.Clear().Append(part); }
        if (IsMe(user.ToString(), domain.Length > 0 ? domain.ToString() : ".", password, out error)) return "yes";
        if (error == 0) error = WrongPassword;
      } finally {
        Wipe(password, Max * 2);
        Marshal.FreeHGlobal(password);
        if (buffer != IntPtr.Zero) { Wipe(buffer, (int)size); CoTaskMemFree(buffer); }
      }
    }
    return "no";
  }
}
'@
Say ([WorklynCheck]::Ask($why))
`;
