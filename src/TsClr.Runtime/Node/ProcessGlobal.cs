using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js global `process` object.
/// </summary>
public static class ProcessGlobal
{
    public static void Install(Realm realm)
    {
        var process = realm.CreateObject();

        // process.env
        var env = realm.CreateObject();
        foreach (System.Collections.DictionaryEntry entry in System.Environment.GetEnvironmentVariables())
            env.Set(new JSString(entry.Key?.ToString() ?? ""), new JSString(entry.Value?.ToString() ?? ""));
        process.Set(new JSString("env"), env);

        // process.argv
        var argv = realm.CreateArray();
        argv.Push(new JSString("dotnet")); // argv[0] = executable
        argv.Push(new JSString("script.ts")); // argv[1] = script
        foreach (var arg in System.Environment.GetCommandLineArgs().Skip(1))
            argv.Push(new JSString(arg));
        process.Set(new JSString("argv"), argv);

        // process.cwd()
        process.DefineMethod("cwd", (_, __) =>
            new JSString(Directory.GetCurrentDirectory()));

        // process.chdir(dir)
        process.DefineMethod("chdir", (_, args) =>
        {
            Directory.SetCurrentDirectory(args.Length > 0 ? args[0].ToStringJS() : ".");
            return JSValue.Undefined;
        }, 1);

        // process.exit(code?)
        process.DefineMethod("exit", (_, args) =>
        {
            var code = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            System.Environment.Exit(code);
            return JSValue.Undefined;
        }, 0);

        // process.pid
        process.Set(new JSString("pid"), new JSNumber(System.Environment.ProcessId));

        // process.platform
        process.Set(new JSString("platform"), new JSString(
            OperatingSystem.IsWindows() ? "win32" :
            OperatingSystem.IsMacOS() ? "darwin" : "linux"));

        // process.arch
        process.Set(new JSString("arch"), new JSString(
            System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant()));

        // process.version
        process.Set(new JSString("version"), new JSString("v20.0.0")); // emulated

        // process.versions
        var versions = realm.CreateObject();
        versions.Set(new JSString("node"), new JSString("20.0.0"));
        versions.Set(new JSString("clr"), new JSString(System.Environment.Version.ToString()));
        versions.Set(new JSString("tsclr"), new JSString("1.0.0"));
        process.Set(new JSString("versions"), versions);

        // process.hrtime.bigint()
        var hrtime = new JSNativeFunction((_, args) =>
        {
            // Returns [seconds, nanoseconds]
            var elapsed = System.Diagnostics.Stopwatch.GetTimestamp();
            var ns = (long)((double)elapsed / System.Diagnostics.Stopwatch.Frequency * 1_000_000_000);
            var result = realm.CreateArray();
            result.Push(new JSNumber(ns / 1_000_000_000));
            result.Push(new JSNumber(ns % 1_000_000_000));
            return result;
        }, "hrtime");
        hrtime.DefineMethod("bigint", (_, __) =>
        {
            var elapsed = System.Diagnostics.Stopwatch.GetTimestamp();
            var ns = (long)((double)elapsed / System.Diagnostics.Stopwatch.Frequency * 1_000_000_000);
            return new JSNumber(ns);
        });
        process.Set(new JSString("hrtime"), hrtime);

        // process.stdout, process.stderr
        var stdout = realm.CreateObject();
        stdout.DefineMethod("write", (_, args) =>
        {
            if (args.Length > 0) Console.Write(args[0].ToStringJS());
            return JSValue.True;
        }, 1);
        process.Set(new JSString("stdout"), stdout);

        var stderr = realm.CreateObject();
        stderr.DefineMethod("write", (_, args) =>
        {
            if (args.Length > 0) Console.Error.Write(args[0].ToStringJS());
            return JSValue.True;
        }, 1);
        process.Set(new JSString("stderr"), stderr);

        // process.nextTick (routes to microtask queue)
        process.DefineMethod("nextTick", (_, args) =>
        {
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (callback.IsCallable)
            {
                var loop = TsClr.Runtime.Async.EventLoop.Current;
                var callArgs = args.Length > 1 ? args[1..] : Array.Empty<JSValue>();
                if (loop != null)
                    loop.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, callArgs));
                else
                    callback.Call(JSValue.Undefined, callArgs);
            }
            return JSValue.Undefined;
        }, 1);

        // process.memoryUsage()
        process.DefineMethod("memoryUsage", (_, __) =>
        {
            var mem = realm.CreateObject();
            mem.Set(new JSString("heapUsed"), new JSNumber(GC.GetTotalMemory(false)));
            mem.Set(new JSString("heapTotal"), new JSNumber(GC.GetGCMemoryInfo().TotalAvailableMemoryBytes));
            mem.Set(new JSString("rss"), new JSNumber(System.Environment.WorkingSet));
            return mem;
        });

        realm.GlobalObject.Set(new JSString("process"), process);
    }
}
