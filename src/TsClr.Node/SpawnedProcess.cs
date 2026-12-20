using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;

namespace TsClr.Node;

/// <summary>
///   const child = spawn("node", ["server.js"], { stdio: ["pipe", "pipe", "inherit"], env, cwd });
///   child.stdout.on("data", …); child.stdin.write("…"); child.on("close", code => …)
/// A program that cannot be started gives an error event, as in Node, not an exception.
/// </summary>
[JSExport]
public class SpawnedProcess : EventEmitter
{
    private static readonly Dictionary<string, int> Signals = new() { ["SIGHUP"] = 1, ["SIGINT"] = 2, ["SIGQUIT"] = 3, ["SIGKILL"] = 9, ["SIGTERM"] = 15 };

    private readonly System.Diagnostics.Process? _process;
    private readonly EventLoop? _loop = EventLoop.Current;
    private bool _keepsAlive;

    internal SpawnedProcess(string command, string[] arguments, JSObject? options)
    {
        var pipes = new[] { Pipe(options, 0), Pipe(options, 1), Pipe(options, 2) };
        var start = new ProcessStartInfo
        {
            FileName = command,
            RedirectStandardInput = pipes[0] != "inherit",
            RedirectStandardOutput = pipes[1] != "inherit",
            RedirectStandardError = pipes[2] != "inherit",
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        if (Option(options, "shell") is { IsNullOrUndefined: false } shell && shell.ToBoolean())
        {
            start.FileName = shell.Type == JSType.String ? shell.ToStringJS() : OperatingSystem.IsWindows() ? "cmd" : "/bin/sh";
            arguments = [OperatingSystem.IsWindows() ? "/c" : "-c", string.Join(' ', [command, .. arguments])];
        }
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        if (Option(options, "cwd") is { IsNullOrUndefined: false } folder) start.WorkingDirectory = folder.ToStringJS();
        if (Option(options, "env") is { IsObject: true } env)
        {
            start.Environment.Clear();
            foreach (var name in env.AsObject().OwnPropertyKeys())
                if (env.TsClrGet(name) is { IsUndefined: false } value) start.Environment[name] = value.ToStringJS();
        }

        try { _process = System.Diagnostics.Process.Start(start)!; }
        catch (Exception e) when (e is Win32Exception or IOException or InvalidOperationException)
        {
            Stdin = JSValue.FromObject(new NodeWritable());
            Stdout = JSValue.FromObject(new NodeReadable());
            Stderr = JSValue.FromObject(new NodeReadable());
            Later(() =>
            {
                Emit([JSValue.FromString("error"), NotStarted(command, arguments, e)]);
                Emit([JSValue.FromString("close"), JSValue.FromDouble(-2), JSValue.Null]);
            });
            return;
        }

        if (pipes[0] == "pipe") Stdin = JSValue.FromObject(new InputStream(_process.StandardInput.BaseStream));
        else if (pipes[0] == "ignore") _process.StandardInput.Close();
        var output = pipes[1] == "inherit" ? null : NodeReadable.FromStream(_process.StandardOutput.BaseStream);
        var error = pipes[2] == "inherit" ? null : NodeReadable.FromStream(_process.StandardError.BaseStream);
        if (pipes[1] == "pipe") Stdout = JSValue.FromObject(output!);
        if (pipes[2] == "pipe") Stderr = JSValue.FromObject(error!);

        Ref();
        Later(() => Emit([JSValue.FromString("spawn")]));
        // close comes after the exit and the end of both outputs
        var open = 1;
        void Ended()
        {
            if (--open > 0) return;
            Emit([JSValue.FromString("close"), ExitCode, SignalCode]);
            Unref(); // not at the exit: the output may arrive after it
        }
        foreach (var stream in new[] { output, error })
        {
            if (stream == null) continue;
            open++;
            var ended = false; // a listener that comes late makes the stream emit end again
            stream.On("end", JSValue.FromObject(new JSNativeFunction((_, _) =>
            {
                if (!ended) Ended();
                ended = true;
                return JSValue.Undefined;
            })));
        }
        Task.Run(async () =>
        {
            await _process.WaitForExitAsync();
            Later(() =>
            {
                // .NET gives 128 + the signal for a process that a signal ended
                var signal = Signals.FirstOrDefault(s => !OperatingSystem.IsWindows() && _process.ExitCode == 128 + s.Value).Key;
                ExitCode = signal == null ? JSValue.FromDouble(_process.ExitCode) : JSValue.Null;
                SignalCode = signal == null ? JSValue.Null : JSValue.FromString(signal);
                Emit([JSValue.FromString("exit"), ExitCode, SignalCode]);
                Ended();
            });
        });
    }

    public JSValue Stdin { get; } = JSValue.Null;
    public JSValue Stdout { get; } = JSValue.Null;
    public JSValue Stderr { get; } = JSValue.Null;
    public JSValue Pid => _process == null ? JSValue.Undefined : JSValue.FromDouble(_process.Id);
    public JSValue ExitCode { get; private set; } = JSValue.Null;
    public JSValue SignalCode { get; private set; } = JSValue.Null;
    public bool Killed { get; private set; }

    /// <summary>kill([signal]): whether the signal was sent</summary>
    public bool Kill(JSValue[] args)
    {
        if (_process == null || _process.HasExited) return false;
        var signal = args.Length == 0 || args[0].IsNullOrUndefined ? 15 : args[0].IsNumber ? (int)args[0].ToNumber()
            : Signals.TryGetValue(args[0].ToStringJS(), out var known) ? known : throw new JSTypeError($"Unknown signal: {args[0].ToStringJS()}");
        try
        {
            if (signal == 9 || OperatingSystem.IsWindows()) _process.Kill();
            else if (Send(_process.Id, signal) != 0) return false;
        }
        catch (InvalidOperationException) { return false; } // it ended just now
        if (signal != 0) Killed = true;
        return true;
    }

    /// <summary>A child keeps the program alive, until unref()</summary>
    public void Ref()
    {
        if (_keepsAlive || _process == null) return;
        _keepsAlive = true;
        _loop?.Ref();
    }

    public void Unref()
    {
        if (!_keepsAlive) return;
        _keepsAlive = false;
        _loop?.Unref();
    }

    [DllImport("libc", EntryPoint = "kill")]
    private static extern int Send(int process, int signal);

    private void Later(Action action)
    {
        if (_loop == null) { action(); return; }
        _loop.Ref();
        _loop.EnqueueMicrotask(() => { _loop.Unref(); action(); });
    }

    private static JSValue Option(JSObject? options, string name) => options?.TsClrGet(name) ?? JSValue.Undefined;

    /// <summary>What a standard stream is: pipe, ignore or inherit</summary>
    private static string Pipe(JSObject? options, int stream)
    {
        var stdio = Option(options, "stdio");
        var kind = stdio.AsArray() is { } each ? stream < each.ArrayLength ? each.GetIndex(stream) : JSValue.Undefined : stdio;
        if (kind.IsNullOrUndefined) return "pipe";
        return kind.Type == JSType.String && kind.ToStringJS() is "ignore" or "inherit" ? kind.ToStringJS()
            : kind.Type == JSType.String ? "pipe" : "inherit"; // a file descriptor or a stream of this process
    }

    private static JSValue NodeError(string message) => Runtime.Environment.Realm.Current.GlobalObject.TsClrGet("Error").Construct([JSValue.FromString(message)]);

    private static JSValue NotStarted(string command, string[] arguments, Exception e)
    {
        var code = e is Win32Exception { NativeErrorCode: 13 } ? "EACCES" : "ENOENT";
        var error = NodeError($"spawn {command} {code}");
        var details = error.AsObject();
        details.TsClrSet("code", JSValue.FromString(code));
        details.TsClrSet("errno", JSValue.FromDouble(code == "ENOENT" ? -2 : -13));
        details.TsClrSet("syscall", JSValue.FromString("spawn " + command));
        details.TsClrSet("path", JSValue.FromString(command));
        details.TsClrSet("spawnargs", JSValue.FromObject(Runtime.Environment.Realm.Current.CreateArray([.. arguments.Select(JSValue.FromString)])));
        return error;
    }

    /// <summary>The standard input of the child: what is written goes to it at once, and end() closes it</summary>
    [JSExport]
    private sealed class InputStream : NodeWritable
    {
        private readonly Stream _stream;

        internal InputStream(Stream stream)
        {
            _stream = stream;
            On("close", JSValue.FromObject(new JSNativeFunction((_, _) => { try { _stream.Dispose(); } catch (IOException) { } return JSValue.Undefined; })));
        }

        protected override int DoWrite(JSValue chunk)
        {
            var bytes = NodeBuffer.Extract(chunk) is { } buffer ? buffer.Data.AsSpan(buffer.Offset, buffer.Length) : System.Text.Encoding.UTF8.GetBytes(chunk.ToStringJS());
            try
            {
                _stream.Write(bytes);
                _stream.Flush();
            }
            catch (Exception e) when (e is IOException or ObjectDisposedException)
            {
                var error = NodeError("write EPIPE");
                error.AsObject().TsClrSet("code", JSValue.FromString("EPIPE"));
                Emit([JSValue.FromString("error"), error]);
            }
            return 0; // nothing waits
        }
    }
}
