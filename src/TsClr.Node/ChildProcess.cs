using System.Diagnostics;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import { execSync, exec } from 'child_process';
///   const output = execSync("echo hello").toString();
///   exec("echo hello", (err, stdout, stderr) => { ... });
/// </summary>
[JSExport(Module = "child_process")]
public static class ChildProcess
{
    public static JSValue ExecSync(JSValue[] args)
    {
        var command = Args.RequireString(args, 0, "command");
        var options = args.Length > 1 && args[1].IsObject ? args[1].AsObject() : null;
        var encoding = options?.Get("encoding");
        var cwd = options?.Get("cwd");
        var timeout = options?.Get("timeout");

        var isWindows = OperatingSystem.IsWindows();
        var psi = new ProcessStartInfo
        {
            FileName = isWindows ? "cmd" : "/bin/sh",
            Arguments = isWindows ? $"/c {command}" : $"-c \"{command.Replace("\"", "\\\"")}\"",
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };

        if (cwd != null && !cwd.Value.IsNullOrUndefined)
            psi.WorkingDirectory = cwd.Value.ToStringJS();

        using var process = System.Diagnostics.Process.Start(psi)!;
        var stdout = process.StandardOutput.ReadToEnd();
        var stderr = process.StandardError.ReadToEnd();

        var timeoutMs = timeout != null && !timeout.Value.IsNullOrUndefined ? (int)timeout.Value.ToNumber() : 0;
        if (timeoutMs > 0)
            process.WaitForExit(timeoutMs);
        else
            process.WaitForExit();

        if (process.ExitCode != 0)
        {
            var err = Realm.Current.CreateObject();
            err.Set("message", $"Command failed: {command}");
            err.Set("status", (double)process.ExitCode);
            err.Set("stderr", stderr);
            err.Set("stdout", stdout);
            throw new JSException(JSValue.FromObject(err));
        }

        return JSBindingRegistry.Wrap(Realm.Current, new NodeBuffer(System.Text.Encoding.UTF8.GetBytes(stdout)));
    }

    public static JSValue ExecFileSync(JSValue[] args)
    {
        // Delegate to execSync for now
        return ExecSync(args);
    }

    public static void Exec(JSValue[] args)
    {
        var command = Args.RequireString(args, 0, "command");
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;

        var loop = EventLoop.Current;
        Task.Run(() =>
        {
            try
            {
                var isWindows = OperatingSystem.IsWindows();
                var psi = new ProcessStartInfo
                {
                    FileName = isWindows ? "cmd" : "/bin/sh",
                    Arguments = isWindows ? $"/c {command}" : $"-c \"{command.Replace("\"", "\\\"")}\"",
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };
                using var process = System.Diagnostics.Process.Start(psi)!;
                var stdout = process.StandardOutput.ReadToEnd();
                var stderr = process.StandardError.ReadToEnd();
                process.WaitForExit();

                loop?.EnqueueMicrotask(() =>
                {
                    if (process.ExitCode != 0)
                    {
                        var err = Realm.Current.CreateObject();
                        err.Set("message", $"Command failed: {command}");
                        err.Set("code", (double)process.ExitCode);
                        callback.Call(JSValue.Undefined, [err, JSValue.FromString(stdout), JSValue.FromString(stderr)]);
                    }
                    else
                    {
                        callback.Call(JSValue.Undefined, [JSValue.Null, JSValue.FromString(stdout), JSValue.FromString(stderr)]);
                    }
                });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() =>
                {
                    callback.Call(JSValue.Undefined, [Fs.CreateNodeError(ex), JSValue.FromString(""), JSValue.FromString("")]);
                });
            }
        });
    }

    public static JSValue SpawnSync(JSValue[] args)
    {
        var command = Args.RequireString(args, 0, "command");
        var spawnArgs = args.Length > 1 && args[1].AsArray() is { } argsArr
            ? Enumerable.Range(0, argsArr.ArrayLength).Select(i => argsArr.GetIndex(i).ToStringJS()).ToArray()
            : Array.Empty<string>();

        var psi = new ProcessStartInfo
        {
            FileName = command,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var arg in spawnArgs) psi.ArgumentList.Add(arg);

        try
        {
            using var process = System.Diagnostics.Process.Start(psi)!;
            var stdout = process.StandardOutput.ReadToEnd();
            var stderr = process.StandardError.ReadToEnd();
            process.WaitForExit();

            var result = Realm.Current.CreateObject();
            result.Set("status", (double)process.ExitCode);
            result.Set("stdout", stdout);
            result.Set("stderr", stderr);
            result.Set("pid", (double)process.Id);
            return result;
        }
        catch (Exception ex)
        {
            var result = Realm.Current.CreateObject();
            result.Set("status", 1.0);
            result.Set("error", ex.Message);
            result.Set("stdout", "");
            result.Set("stderr", "");
            return result;
        }
    }
}
