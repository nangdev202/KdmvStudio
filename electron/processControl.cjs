/** Freezes and unfreezes a running program, so an encode can be paused without losing its work. */
const { execFile } = require('child_process');

function windows(action, pid) {
  const script = [
    `Add-Type -Name P -Namespace K -MemberDefinition '[DllImport("ntdll.dll")] public static extern int Nt${action}Process(System.IntPtr handle);'`,
    `exit [K.P]::Nt${action}Process([System.Diagnostics.Process]::GetProcessById(${Number(pid)}).Handle)`,
  ].join('; ');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000 },
      (error) => (error ? reject(new Error('The encoder could not be paused or resumed.')) : resolve()));
  });
}

const suspend = async (pid) => (process.platform === 'win32' ? windows('Suspend', pid) : void process.kill(pid, 'SIGSTOP'));
const resume = async (pid) => (process.platform === 'win32' ? windows('Resume', pid) : void process.kill(pid, 'SIGCONT'));

module.exports = { suspend, resume };
