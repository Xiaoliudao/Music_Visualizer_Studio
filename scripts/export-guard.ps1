param(
  [string]$Mode, [string]$Workspace, [string]$JobId,
  [int]$GuardPid, [long]$LaunchedAt, [string]$NodePath, [string]$WorkerPath
)
$ErrorActionPreference = 'Stop'
$studioJobName = 'Local\MusicVisualizer-' + $JobId
$studioNative = @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class VisualizerExportGuard {
  [StructLayout(LayoutKind.Sequential)]
  struct Limits {
    public long PerProcess, PerJob;
    public uint Flags;
    public UIntPtr Minimum, Maximum;
    public uint ProcessLimit;
    public UIntPtr Affinity;
    public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimits {
    public Limits Basic;
    public ulong Read, Write, Other, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Accounting {
    public long User, Kernel, PeriodUser, PeriodKernel;
    public uint Faults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Startup {
    public uint Size;
    public IntPtr Reserved, Desktop, Title;
    public uint X, Y, Width, Height, XCount, YCount, Fill, Flags;
    public short Window, ReservedSize;
    public IntPtr ReservedPointer, Input, Output, Error;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Child {
    public IntPtr Process, Thread;
    public uint ProcessId, ThreadId;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits value, uint size);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool QueryInformationJobObject(IntPtr job, int type, out Accounting value, uint size, IntPtr returned);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CreateProcess(string app, StringBuilder command, IntPtr pa, IntPtr ta,
    bool inherit, uint flags, IntPtr env, string current, ref Startup startup, out Child child);
  [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  static uint Count(IntPtr job) {
    Accounting value;
    if (!QueryInformationJobObject(job, 1, out value, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero))
      throw new Win32Exception();
    return value.ActiveProcesses;
  }

  public static bool HasProcesses(string name) {
    IntPtr job = OpenJobObject(4, false, name);
    if (job == IntPtr.Zero) {
      int error = Marshal.GetLastWin32Error();
      if (error == 2) return false;
      throw new Win32Exception(error);
    }
    try { return Count(job) > 0; }
    finally { CloseHandle(job); }
  }

  public static int Run(string node, string script, string work, string name) {
    IntPtr job = CreateJobObject(IntPtr.Zero, name);
    if (job == IntPtr.Zero) throw new Win32Exception();
    Child child = new Child();
    bool assigned = false;
    try {
      ExtendedLimits limits = new ExtendedLimits();
      limits.Basic.Flags = 0x2000;
      if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits))))
        throw new Win32Exception();
      Startup startup = new Startup();
      startup.Size = (uint)Marshal.SizeOf(typeof(Startup));
      var command = new StringBuilder("\"" + node + "\" \"" + script + "\" \"" + work + "\"");
      // Attach while suspended, before Chromium or FFmpeg can be spawned.
      if (!CreateProcess(node, command, IntPtr.Zero, IntPtr.Zero, false,
          0x08000004, IntPtr.Zero, work, ref startup, out child)) throw new Win32Exception();
      assigned = AssignProcessToJobObject(job, child.Process);
      if (!assigned) throw new Win32Exception();
      if (ResumeThread(child.Thread) == UInt32.MaxValue) throw new Win32Exception();

      string heartbeat = Path.Combine(work, "heartbeat");
      File.WriteAllText(heartbeat, "");
      DateTime marked = DateTime.UtcNow;
      while (true) {
        uint state = WaitForSingleObject(child.Process, 200);
        if (state == 0) break;
        if (state != 258) throw new Win32Exception();
        if (File.Exists(Path.Combine(work, "cancel"))) return 2;
        if (DateTime.UtcNow - marked > TimeSpan.FromSeconds(2)) {
          marked = DateTime.UtcNow;
          File.SetLastWriteTimeUtc(heartbeat, marked);
        }
      }
      uint exitCode;
      if (!GetExitCodeProcess(child.Process, out exitCode)) throw new Win32Exception();
      return (int)exitCode;
    } finally {
      try {
        if (assigned && Count(job) > 0) {
          if (!TerminateJobObject(job, 2)) throw new Win32Exception();
          while (Count(job) > 0) Thread.Sleep(60);
        } else if (!assigned && child.Process != IntPtr.Zero) {
          TerminateProcess(child.Process, 2);
          WaitForSingleObject(child.Process, UInt32.MaxValue);
        }
      } finally {
        if (child.Thread != IntPtr.Zero) CloseHandle(child.Thread);
        if (child.Process != IntPtr.Zero) CloseHandle(child.Process);
        CloseHandle(job);
      }
    }
  }
}
'@

if ($Mode -eq 'Probe') {
  Add-Type -TypeDefinition $studioNative
  $studioProcess = Get-Process -Id $GuardPid -ErrorAction SilentlyContinue
  $studioAlive = $false
  if ($studioProcess) {
    $studioStarted = ([DateTimeOffset]$studioProcess.StartTime).ToUnixTimeMilliseconds()
    $studioAlive = [Math]::Abs($studioStarted - $LaunchedAt) -lt 5000
  }
  if ($studioAlive -or [VisualizerExportGuard]::HasProcesses($studioJobName)) { 'active' } else { 'exited' }
  exit 0
}

$studioOutcome = @{code=1; error=$null}
try {
  $studioReady = Join-Path $Workspace 'launch'
  $studioDeadline = [DateTime]::UtcNow.AddSeconds(20)
  while (-not (Test-Path -LiteralPath $studioReady)) {
    if ([DateTime]::UtcNow -ge $studioDeadline) { throw 'The service did not authorize the export worker.' }
    Start-Sleep -Milliseconds 80
  }
  if (Test-Path -LiteralPath (Join-Path $Workspace 'cancel')) {
    $studioOutcome.code = 2
  } else {
    Add-Type -TypeDefinition $studioNative
    $studioOutcome.code = [VisualizerExportGuard]::Run($NodePath, $WorkerPath, $Workspace, $studioJobName)
  }
} catch {
  # If a guard error occurs during cleanup, the next service must probe the job object.
  $studioOutcome.error = $_.Exception.Message
  $studioOutcome.code = 1
  $studioOutcome.verify = $true
}
$studioResult = Join-Path $Workspace 'exit.json'
$studioTemp = $studioResult + '.tmp'
[IO.File]::WriteAllText($studioTemp, ($studioOutcome | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
[IO.File]::Move($studioTemp, $studioResult)

