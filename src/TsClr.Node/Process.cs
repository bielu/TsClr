using System.Runtime.InteropServices;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Node.js 'process' global bindings — process info and control.
/// </summary>
[JSExport("process")]
public static class Process
{
    [JSExport("platform")]
    public static string Platform =>
        OperatingSystem.IsWindows() ? "win32" :
        OperatingSystem.IsMacOS() ? "darwin" : "linux";

    [JSExport("arch")]
    public static string Arch =>
        RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant();

    [JSExport("version")]
    public static string Version => "v20.0.0";

    [JSExport("pid")]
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

    [JSExport("uptime")]
    public static double Uptime() => System.Environment.TickCount64 / 1000.0;

    [JSExport("cpuUsage")]
    public static JSValue CpuUsage()
    {
        var obj = Realm.Current.CreateObject();
        var proc = System.Diagnostics.Process.GetCurrentProcess();
        obj.Set("user", proc.UserProcessorTime.TotalMicroseconds);
        obj.Set("system", proc.PrivilegedProcessorTime.TotalMicroseconds);
        return obj;
    }

    [JSExport("chdir")]
    public static void Chdir(string path) => Directory.SetCurrentDirectory(path);

    [JSExport("execPath")]
    public static string ExecPath => System.Environment.ProcessPath ?? "";

    [JSExport("title")]
    public static string Title => System.Diagnostics.Process.GetCurrentProcess().ProcessName;

    [JSExport("env")]
    public static JSValue Env
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (System.Collections.DictionaryEntry entry in System.Environment.GetEnvironmentVariables())
                obj.Set(entry.Key.ToString()!, entry.Value?.ToString() ?? "");
            return obj;
        }
    }

    [JSExport("argv")]
    public static JSValue Argv
    {
        get
        {
            var arr = Realm.Current.CreateArray();
            arr.Push(JSValue.FromString(ExecPath));
            foreach (var arg in System.Environment.GetCommandLineArgs())
                arr.Push(JSValue.FromString(arg));
            return arr;
        }
    }

    [JSExport("versions")]
    public static JSValue Versions
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.Set("node", "20.0.0");
            obj.Set("tsclr", "1.0.0");
            obj.Set("dotnet", System.Environment.Version.ToString());
            return obj;
        }
    }

    [JSExport("nextTick")]
    public static void NextTick(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callArgs = args.Length > 1 ? args[1..] : Array.Empty<JSValue>();
        var loop = EventLoop.Current;
        if (loop != null) loop.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, callArgs));
        else callback.Call(JSValue.Undefined, callArgs);
    }
}
