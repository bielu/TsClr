using TsClr.Runtime.Globals;
using System.Runtime.InteropServices;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js 'os' module bindings — operating system utilities.
/// </summary>
[JSExport(Module = "os")]
public static class Os
{
    [JSExport("EOL")] public static string EOL => System.Environment.NewLine;

    [JSExport("platform")]
    public static string Platform() => System.Environment.OSVersion.Platform switch
    {
        PlatformID.Win32NT => "win32",
        PlatformID.Unix => OperatingSystem.IsMacOS() ? "darwin" : "linux",
        PlatformID.MacOSX => "darwin",
        _ => "unknown"
    };

    [JSExport("arch")]
    public static string Arch() => RuntimeInformation.ProcessArchitecture switch
    {
        Architecture.X64 => "x64",
        Architecture.Arm64 => "arm64",
        Architecture.X86 => "ia32",
        Architecture.Arm => "arm",
        _ => "unknown"
    };

    [JSExport("homedir")]
    public static string Homedir() =>
        System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile);

    [JSExport("tmpdir")]
    public static string Tmpdir() =>
        System.IO.Path.GetTempPath().TrimEnd(System.IO.Path.DirectorySeparatorChar);

    [JSExport("hostname")]
    public static string Hostname() => System.Environment.MachineName;

    [JSExport("type")]
    public static string Type() =>
        OperatingSystem.IsWindows() ? "Windows_NT" :
        OperatingSystem.IsMacOS() ? "Darwin" : "Linux";

    [JSExport("release")]
    public static string Release() => System.Environment.OSVersion.VersionString;

    [JSExport("cpus")]
    public static JSValue Cpus()
    {
        var realm = Realm.Current;
        var arr = realm.CreateArray();
        var count = System.Environment.ProcessorCount;
        for (int i = 0; i < count; i++)
        {
            var cpu = realm.CreateObject();
            cpu.Set("model", "CPU " + i);
            cpu.Set("speed", 0.0);
            var times = realm.CreateObject();
            times.Set("user", 0.0);
            times.Set("nice", 0.0);
            times.Set("sys", 0.0);
            times.Set("idle", 0.0);
            times.Set("irq", 0.0);
            cpu.Set("times", times);
            arr.Push(cpu);
        }
        return arr;
    }

    [JSExport("freemem")]
    public static double Freemem() => GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;

    [JSExport("totalmem")]
    public static double Totalmem() => GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;

    [JSExport("uptime")]
    public static double Uptime() => System.Environment.TickCount64 / 1000.0;
}
