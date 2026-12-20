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
        var encoding = options?.TsClrGet("encoding");
        var cwd = options?.TsClrGet("cwd");
        var timeout = options?.TsClrGet("timeout");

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

        if (cwd is { IsNullOrUndefined: false })
            psi.WorkingDirectory = cwd.Value.ToStringJS();

        using var process = System.Diagnostics.Process.Start(psi)!;
        var stdout = process.StandardOutput.ReadToEnd();
        var stderr = process.StandardError.ReadToEnd();

        var timeoutMs = timeout is { IsNullOrUndefined: false } ? (int)timeout.Value.ToNumber() : 0;
        if (timeoutMs > 0)
            process.WaitForExit(timeoutMs);
        else
            process.WaitForExit();

        if (process.ExitCode != 0)
        {
            var err = Realm.Current.CreateObject();
            err.TsClrSet("message", $"Command failed: {command}");
            err.TsClrSet("status", (double)process.ExitCode);
            err.TsClrSet("stderr", stderr);
            err.TsClrSet("stdout", stdout);
            throw new JSException(JSValue.FromObject(err));
        }

        if (encoding is { IsNullOrUndefined: false })
            return JSValue.FromString(stdout);
        return JSValue.FromObject(new NodeBuffer(System.Text.Encoding.UTF8.GetBytes(stdout)));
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
        loop?.Ref();
        Task.Run(async () =>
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
                var process = new System.Diagnostics.Process();
                process.StartInfo = psi;
                process.Start();
                var stdout = process.StandardOutput.ReadToEnd();
                var stderr = process.StandardError.ReadToEnd();
                process.WaitForExit();
                var exitCode = process.ExitCode;
                process.Close();

                loop?.EnqueueMicrotask(() =>
                {
                    if (exitCode != 0)
                    {
                        var err = Realm.Current.CreateObject();
                        err.TsClrSet("message", $"Command failed: {command}");
                        err.TsClrSet("code", (double)exitCode);
                        callback.Call(JSValue.Undefined, [JSValue.FromObject(err), JSValue.FromString(stdout), JSValue.FromString(stderr)]);
                    }
                    else
                    {
                        callback.Call(JSValue.Undefined, [JSValue.Null, JSValue.FromString(stdout), JSValue.FromString(stderr)]);
                    }
                    loop?.Unref();
                });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() =>
                {
                    callback.Call(JSValue.Undefined, [Fs.CreateNodeError(ex), JSValue.FromString(""), JSValue.FromString("")]);
                    loop?.Unref();
                });
            }
        });
    }

    public static JSValue Spawn(JSValue[] args)
    {
        var command = Args.RequireString(args, 0, "command");
        var spawnArgs = args.Length > 1 && args[1].AsArray() is { } argsArr
            ? Enumerable.Range(0, argsArr.ArrayLength).Select(i => argsArr.GetIndex(i).ToStringJS()).ToArray()
            : Array.Empty<string>();

        // spawn(command, options) leaves the arguments out
        var last = args.Length > 1 ? args[^1] : JSValue.Undefined;
        return JSValue.FromObject(new SpawnedProcess(command, spawnArgs, last.IsObject && last.AsArray() == null ? last.AsObject() : null));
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
            result.TsClrSet("status", (double)process.ExitCode);
            result.TsClrSet("stdout", stdout);
            result.TsClrSet("stderr", stderr);
            result.TsClrSet("pid", (double)process.Id);
            return result;
        }
        catch (Exception ex)
        {
            var result = Realm.Current.CreateObject();
            result.TsClrSet("status", 1.0);
            result.TsClrSet("error", ex.Message);
            result.TsClrSet("stdout", "");
            result.TsClrSet("stderr", "");
            return result;
        }
    }
}
