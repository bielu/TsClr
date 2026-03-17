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
            env.Set(entry.Key?.ToString() ?? "", entry.Value?.ToString() ?? "");
        process.Set("env", env);

        // process.argv
        var argv = realm.CreateArray();
        argv.Push(new JSString("dotnet")); // argv[0] = executable
        argv.Push(new JSString("script.ts")); // argv[1] = script
        foreach (var arg in System.Environment.GetCommandLineArgs().Skip(1))
            argv.Push(new JSString(arg));
        process.Set("argv", argv);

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
        process.Set("pid", (double)System.Environment.ProcessId);

        // process.platform
        process.Set("platform",
            OperatingSystem.IsWindows() ? "win32" :
            OperatingSystem.IsMacOS() ? "darwin" : "linux");

        // process.arch
        process.Set("arch",
            System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant());

        // process.version
        process.Set("version", "v20.0.0"); // emulated

        // process.versions
        var versions = realm.CreateObject();
        versions.Set("node", "20.0.0");
        versions.Set("clr", System.Environment.Version.ToString());
        versions.Set("tsclr", "1.0.0");
        process.Set("versions", versions);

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
        process.Set("hrtime", hrtime);

        // process.stdout, process.stderr
        var stdout = realm.CreateObject();
        stdout.DefineMethod("write", (_, args) =>
        {
            if (args.Length > 0) Console.Write(args[0].ToStringJS());
            return JSValue.True;
        }, 1);
        process.Set("stdout", stdout);

        var stderr = realm.CreateObject();
        stderr.DefineMethod("write", (_, args) =>
        {
            if (args.Length > 0) Console.Error.Write(args[0].ToStringJS());
            return JSValue.True;
        }, 1);
        process.Set("stderr", stderr);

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
            mem.Set("heapUsed", (double)GC.GetTotalMemory(false));
            mem.Set("heapTotal", (double)GC.GetGCMemoryInfo().TotalAvailableMemoryBytes);
            mem.Set("rss", (double)System.Environment.WorkingSet);
            return mem;
        });

        realm.GlobalObject.Set("process", process);
    }
}
