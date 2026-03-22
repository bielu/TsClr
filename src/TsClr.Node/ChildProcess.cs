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
            err.TsClrSet("message", $"Command failed: {command}");
            err.TsClrSet("status", (double)process.ExitCode);
            err.TsClrSet("stderr", stderr);
            err.TsClrSet("stdout", stdout);
            throw new JSException(JSValue.FromObject(err));
        }

        if (encoding != null && !encoding.Value.IsNullOrUndefined)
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

        var options = args.Length > 2 && args[2].IsObject ? args[2].AsObject() : null;
        var cwd = options?.TsClrGet("cwd");

        var psi = new ProcessStartInfo
        {
            FileName = command,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var arg in spawnArgs) psi.ArgumentList.Add(arg);
        if (cwd != null && !cwd.Value.IsNullOrUndefined)
            psi.WorkingDirectory = cwd.Value.ToStringJS();

        var childProc = System.Diagnostics.Process.Start(psi)!;
        var child = new SpawnedProcess(childProc);
        return JSValue.FromObject(child);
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

[JSExport]
public class SpawnedProcess : EventEmitter
{
    private readonly System.Diagnostics.Process _process;

    internal SpawnedProcess(System.Diagnostics.Process process)
    {
        _process = process;
        var loop = EventLoop.Current;

        // Read stdout asynchronously
        Task.Run(async () =>
        {
            var buffer = new char[4096];
            int read;
            while ((read = await _process.StandardOutput.ReadAsync(buffer)) > 0)
            {
                var data = new string(buffer, 0, read);
                loop?.EnqueueMicrotask(() =>
                    Emit([JSValue.FromString("stdout"), JSValue.FromString(data)]));
            }
        });

        // Read stderr asynchronously
        Task.Run(async () =>
        {
            var buffer = new char[4096];
            int read;
            while ((read = await _process.StandardError.ReadAsync(buffer)) > 0)
            {
                var data = new string(buffer, 0, read);
                loop?.EnqueueMicrotask(() =>
                    Emit([JSValue.FromString("stderr"), JSValue.FromString(data)]));
            }
        });

        // Wait for exit
        Task.Run(async () =>
        {
            await _process.WaitForExitAsync();
            loop?.EnqueueMicrotask(() =>
            {
                Emit([JSValue.FromString("close"), JSValue.FromDouble(_process.ExitCode)]);
                Emit([JSValue.FromString("exit"), JSValue.FromDouble(_process.ExitCode)]);
            });
        });
    }

    public double Pid => _process.Id;

    public void Kill(JSValue[] args)
    {
        try { _process.Kill(); }
        catch { }
    }
}
