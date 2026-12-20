using System.Runtime.InteropServices;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using JSNumber = TsClr.Runtime.CilBinding.JSNumber;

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
    public static double Pid => Environment.ProcessId;

    [JSExport("cwd")]
    public static string Cwd() => Directory.GetCurrentDirectory();

    [JSExport("exit")]
    public static void Exit(double code) => Environment.Exit((int)code);

    [JSExport("memoryUsage")]
    public static JSValue MemoryUsage()
    {
        var mem = Realm.Current.CreateObject();
        mem.TsClrSet("heapUsed", (double)GC.GetTotalMemory(false));
        mem.TsClrSet("heapTotal", (double)GC.GetGCMemoryInfo().TotalAvailableMemoryBytes);
        mem.TsClrSet("rss", (double)Environment.WorkingSet);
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
    public static double Uptime() => Environment.TickCount64 / 1000.0;

    [JSExport("cpuUsage")]
    public static JSValue CpuUsage()
    {
        var obj = Realm.Current.CreateObject();
        var proc = System.Diagnostics.Process.GetCurrentProcess();
        obj.TsClrSet("user", proc.UserProcessorTime.TotalMicroseconds);
        obj.TsClrSet("system", proc.PrivilegedProcessorTime.TotalMicroseconds);
        return obj;
    }

    [JSExport("chdir")]
    public static void Chdir(string path) => Directory.SetCurrentDirectory(path);

    // A property with a setter can be assigned to in JavaScript, which then keeps the new value itself: programs replace these
    [JSExport("execPath")]
    public static string ExecPath { get => Environment.ProcessPath ?? ""; set { } }

    [JSExport("title")]
    public static string Title { get => System.Diagnostics.Process.GetCurrentProcess().ProcessName; set { } }

    [JSExport("env")]
    public static JSValue Env
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
            {
                obj.TsClrSet(entry.Key.ToString()!, entry.Value?.ToString() ?? "");
            }
            return obj;
        }
        set { }
    }

    [JSExport("argv")]
    public static JSValue Argv
    {
        get
        {
            var arr = Realm.Current.CreateArray();
            arr.Push(JSValue.FromString(ExecPath));
            foreach (var arg in Environment.GetCommandLineArgs())
            {
                arr.Push(JSValue.FromString(arg));
            }
            return arr;
        }
        set { }
    }

    [JSExport("versions")]
    public static JSValue Versions
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.TsClrSet("node", "20.0.0");
            obj.TsClrSet("tsclr", "1.0.0");
            obj.TsClrSet("dotnet", Environment.Version.ToString());
            return obj;
        }
    }

    [JSExport("nextTick")]
    public static void NextTick(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callArgs = args.Length > 1 ? args[1..] : Array.Empty<JSValue>();
        var loop = EventLoop.Current;
        if (loop != null)
        {
            loop.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, callArgs));
        }
        else callback.Call(JSValue.Undefined, callArgs);
    }

    private static readonly EventEmitter _events = new();

    [JSExport("on")]
    public static JSValue On(JSValue[] args)
    {
        var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
        var callback = args.Length > 1 ? args[1] : JSValue.Undefined;
        _events.On(eventName, callback);
        ListenToRejections(eventName);

        // Special handling for 'exit' — register with AppDomain
        if (eventName == "exit")
        {
            AppDomain.CurrentDomain.ProcessExit += (_, _) =>
                callback.Call(JSValue.Undefined, [JSValue.FromDouble(0)]);
        }
        else if (eventName == "uncaughtException")
        {
            AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            {
                var err = e.ExceptionObject is Exception ex
                    ? JSValue.FromString(ex.Message)
                    : JSValue.FromString("Unknown error");
                callback.Call(JSValue.Undefined, [err]);
            };
        }

        // Return a process-like object for chaining
        return JSValue.Undefined;
    }

    [JSExport("once")]
    public static JSValue Once(JSValue[] args)
    {
        var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
        var callback = args.Length > 1 ? args[1] : JSValue.Undefined;
        _events.Once(eventName, callback);
        ListenToRejections(eventName);
        return JSValue.Undefined;
    }

    private static void ListenToRejections(string eventName)
    {
        if (eventName is "unhandledRejection" or "rejectionHandled")
            UnhandledRejections.Listener = static (name, args) => _events.Emit([JSValue.FromString(name), .. args]);
    }

    [JSExport("off")]
    public static JSValue Off(JSValue[] args)
    {
        var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
        var callback = args.Length > 1 ? args[1] : JSValue.Undefined;
        _events.Off(eventName, callback);
        return JSValue.Undefined;
    }

    [JSExport("emit")]
    public static bool EmitEvent(JSValue[] args)
    {
        return _events.Emit(args);
    }

    [JSExport("emitWarning")]
    public static void EmitWarning(JSValue[] args)
    {
        var msg = args.Length > 0 ? args[0].ToStringJS() : "";
        Console.Error.WriteLine($"(node:warning) {msg}");
    }

    [JSExport("kill")]
    public static void Kill(JSValue[] args)
    {
        var pid = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        try { System.Diagnostics.Process.GetProcessById(pid).Kill(); }
        catch { }
    }

    [JSExport("stdout")]
    public static JSValue Stdout
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.DefineMethod("write", (_, a) =>
            {
                if (a.Length > 0) Console.Out.Write(a[0].ToStringJS());
                return JSValue.True;
            });
            obj.TsClrSet("isTTY", false);
            return obj;
        }
    }

    [JSExport("stderr")]
    public static JSValue Stderr
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.DefineMethod("write", (_, a) =>
            {
                if (a.Length > 0) Console.Error.Write(a[0].ToStringJS());
                return JSValue.True;
            });
            obj.TsClrSet("isTTY", false);
            return obj;
        }
    }

    [JSExport("stdin")]
    public static JSValue Stdin
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.DefineMethod("on", (self, _a) => self);
            obj.TsClrSet("isTTY", false);
            return obj;
        }
    }

    [JSExport("abort")]
    public static void Abort() => Environment.Exit(134);
}
