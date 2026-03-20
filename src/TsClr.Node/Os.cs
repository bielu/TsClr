using System.Runtime.InteropServices;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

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
            cpu.TsClrSet("model", "CPU " + i);
            cpu.TsClrSet("speed", 0.0);
            var times = realm.CreateObject();
            times.TsClrSet("user", 0.0);
            times.TsClrSet("nice", 0.0);
            times.TsClrSet("sys", 0.0);
            times.TsClrSet("idle", 0.0);
            times.TsClrSet("irq", 0.0);
            cpu.TsClrSet("times", times);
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

    [JSExport("endianness")]
    public static string Endianness() => BitConverter.IsLittleEndian ? "LE" : "BE";

    [JSExport("availableParallelism")]
    public static double AvailableParallelism() => System.Environment.ProcessorCount;

    [JSExport("machine")]
    public static string Machine() => RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant();

    [JSExport("version")]
    public static string Version() => System.Environment.OSVersion.Version.ToString();

    [JSExport("devNull")]
    public static string DevNull => OperatingSystem.IsWindows() ? @"\\.\nul" : "/dev/null";

    [JSExport("networkInterfaces")]
    public static JSValue NetworkInterfaces()
    {
        var obj = Realm.Current.CreateObject();
        try
        {
            foreach (var iface in System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces())
            {
                var addrs = iface.GetIPProperties().UnicastAddresses;
                var arr = Realm.Current.CreateArray();
                foreach (var addr in addrs)
                {
                    var info = Realm.Current.CreateObject();
                    info.TsClrSet("address", addr.Address.ToString());
                    info.TsClrSet("family", addr.Address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork ? "IPv4" : "IPv6");
                    info.TsClrSet("internal", System.Net.IPAddress.IsLoopback(addr.Address));
                    arr.Push(info);
                }
                obj.TsClrSet(iface.Name, arr);
            }
        }
        catch { }
        return obj;
    }

    [JSExport("userInfo")]
    public static JSValue UserInfo()
    {
        var obj = Realm.Current.CreateObject();
        obj.TsClrSet("username", System.Environment.UserName);
        obj.TsClrSet("homedir", System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile));
        obj.TsClrSet("shell", System.Environment.GetEnvironmentVariable("SHELL") ?? "");
        obj.TsClrSet("uid", -1.0);
        obj.TsClrSet("gid", -1.0);
        return obj;
    }

    [JSExport("loadavg")]
    public static JSValue Loadavg()
    {
        var arr = Realm.Current.CreateArray();
        arr.Push(JSValue.FromDouble(0)); // Not available on all platforms
        arr.Push(JSValue.FromDouble(0));
        arr.Push(JSValue.FromDouble(0));
        return arr;
    }
}
