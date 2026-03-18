using TsClr.Runtime.Globals;
using System.Runtime.InteropServices;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js 'process' global bindings — process info and control.
/// </summary>
[JSScope("process")]
public static class ProcessBindings
{
    [JSProperty("platform")]
    public static string Platform =>
        OperatingSystem.IsWindows() ? "win32" :
        OperatingSystem.IsMacOS() ? "darwin" : "linux";

    [JSProperty("arch")]
    public static string Arch =>
        RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant();

    [JSProperty("version")]
    public static string Version => "v20.0.0";

    [JSProperty("pid")]
    public static double Pid => System.Environment.ProcessId;

    [JSExport("cwd")]
    public static string Cwd() => Directory.GetCurrentDirectory();

    [JSExport("exit")]
    public static void Exit(double code) => System.Environment.Exit((int)code);

    [JSExport("memoryUsage")]
    public static JSValue MemoryUsage()
    {
        var mem = Realm.Current.CreateObject();
        mem.Set("heapUsed", (double)GC.GetTotalMemory(false));
        mem.Set("heapTotal", (double)GC.GetGCMemoryInfo().TotalAvailableMemoryBytes);
        mem.Set("rss", (double)System.Environment.WorkingSet);
        return mem;
    }

    [JSExport("hrtime")]
    public static JSValue Hrtime()
    {
        var elapsed = System.Diagnostics.Stopwatch.GetTimestamp();
        var ns = (long)((double)elapsed / System.Diagnostics.Stopwatch.Frequency * 1_000_000_000);
        var result = Realm.Current.CreateArray();
        result.Push(JSNumber.Create(ns / 1_000_000_000));
        result.Push(JSNumber.Create(ns % 1_000_000_000));
        return result;
    }
}
