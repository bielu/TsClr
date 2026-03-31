using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Console object bindings — log, error, warn, info, debug.
///
/// Instance-based: TextWriters injected via constructor for testability.
///
/// Registration:
///   var console = new ConsoleBindings(Console.Out, Console.Error);
///   JSBindingRegistry.Install(realm, console);
/// </summary>
[JSExport("console", AsScope = true)]
public class Console : JSObject
{
    private readonly TextWriter stdout;
    private readonly TextWriter stderr;

    public Console(TextWriter stdout, TextWriter stderr) { this.stdout = stdout; this.stderr = stderr; }

    /// <summary>
    /// Default constructor using Console.Out/Error.
    /// </summary>
    public Console() : this(System.Console.Out, System.Console.Error) { }

    [JSExport("log")]
    public void Log(JSValue[] args) => PrintArgs(args, stdout);

    [JSExport("error")]
    public void Error(JSValue[] args) => PrintArgs(args, stderr);

    [JSExport("warn")]
    public void Warn(JSValue[] args) => PrintArgs(args, stderr);

    [JSExport("info")]
    public void Info(JSValue[] args) => PrintArgs(args, stdout);

    [JSExport("debug")]
    public void Debug(JSValue[] args) => PrintArgs(args, stdout);

    private static void PrintArgs(JSValue[] args, TextWriter writer)
    {
        if (args.Length == 0) { writer.WriteLine(); return; }

        var parts = new string[args.Length];
        for (var i = 0; i < args.Length; i++)
            parts[i] = FormatValue(args[i]);
        writer.WriteLine(string.Join(" ", parts));
    }

    private static string FormatValue(JSValue value)
    {
        if (value.IsNullOrUndefined) return value.ToStringJS();
        if (value.AsArray() is { } arr)
        {
            var items = new List<string>();
            for (var i = 0; i < arr.ArrayLength; i++)
                items.Add(FormatValue(arr.GetIndex(i)));
            return "[ " + string.Join(", ", items) + " ]";
        }
        return value.ToStringJS();
    }
}
