using System.Runtime.InteropServices;
using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Node.Modules;

public static class OsModule
{
    public static JSObject Create()
    {
        var os = Realm.Current.CreateObject();

        os.DefineMethod("platform", (_, __) => new JSString(Environment.OSVersion.Platform switch
        {
            PlatformID.Win32NT => "win32",
            PlatformID.Unix => OperatingSystem.IsMacOS() ? "darwin" : "linux",
            PlatformID.MacOSX => "darwin",
            _ => "unknown"
        }));

        os.DefineMethod("arch", (_, __) => new JSString(RuntimeInformation.ProcessArchitecture switch
        {
            Architecture.X64 => "x64",
            Architecture.Arm64 => "arm64",
            Architecture.X86 => "ia32",
            Architecture.Arm => "arm",
            _ => "unknown"
        }));

        os.DefineMethod("homedir", (_, __) => new JSString(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)));
        os.DefineMethod("tmpdir", (_, __) => new JSString(Path.GetTempPath().TrimEnd(Path.DirectorySeparatorChar)));
        os.DefineMethod("hostname", (_, __) => new JSString(Environment.MachineName));
        os.DefineMethod("type", (_, __) => new JSString(OperatingSystem.IsWindows() ? "Windows_NT" : OperatingSystem.IsMacOS() ? "Darwin" : "Linux"));
        os.DefineMethod("cpus", (_, __) => Realm.Current.CreateArray()); // stub
        os.DefineMethod("freemem", (_, __) => new JSNumber(GC.GetGCMemoryInfo().TotalAvailableMemoryBytes));
        os.DefineMethod("totalmem", (_, __) => new JSNumber(GC.GetGCMemoryInfo().TotalAvailableMemoryBytes));
        os.DefineMethod("uptime", (_, __) => new JSNumber(Environment.TickCount64 / 1000.0));
        os.DefineMethod("release", (_, __) => new JSString(Environment.OSVersion.VersionString));

        os.Set(new JSString("EOL"), new JSString(Environment.NewLine));

        return os;
    }
}
