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

    [JSExport("constants")]
    public static JSValue Constants
    {
        get
        {
            var obj = Realm.Current.CreateObject();

            var signals = Realm.Current.CreateObject();
            signals.TsClrSet("SIGHUP", 1.0);
            signals.TsClrSet("SIGINT", 2.0);
            signals.TsClrSet("SIGQUIT", 3.0);
            signals.TsClrSet("SIGILL", 4.0);
            signals.TsClrSet("SIGTRAP", 5.0);
            signals.TsClrSet("SIGABRT", 6.0);
            signals.TsClrSet("SIGBUS", 7.0);
            signals.TsClrSet("SIGFPE", 8.0);
            signals.TsClrSet("SIGKILL", 9.0);
            signals.TsClrSet("SIGUSR1", 10.0);
            signals.TsClrSet("SIGSEGV", 11.0);
            signals.TsClrSet("SIGUSR2", 12.0);
            signals.TsClrSet("SIGPIPE", 13.0);
            signals.TsClrSet("SIGALRM", 14.0);
            signals.TsClrSet("SIGTERM", 15.0);
            obj.TsClrSet("signals", signals);

            var errno = Realm.Current.CreateObject();
            errno.TsClrSet("EACCES", -13.0);
            errno.TsClrSet("EADDRINUSE", -98.0);
            errno.TsClrSet("ECONNREFUSED", -111.0);
            errno.TsClrSet("ECONNRESET", -104.0);
            errno.TsClrSet("EEXIST", -17.0);
            errno.TsClrSet("EISDIR", -21.0);
            errno.TsClrSet("EMFILE", -24.0);
            errno.TsClrSet("ENOENT", -2.0);
            errno.TsClrSet("ENOTDIR", -20.0);
            errno.TsClrSet("ENOTEMPTY", -39.0);
            errno.TsClrSet("EPERM", -1.0);
            errno.TsClrSet("ETIMEDOUT", -110.0);
            obj.TsClrSet("errno", errno);

            return obj;
        }
    }
}
