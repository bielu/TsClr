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
public class ConsoleBindings
{
    private readonly TextWriter _stdout;
    private readonly TextWriter _stderr;

    public ConsoleBindings(TextWriter stdout, TextWriter stderr)
    {
        _stdout = stdout;
        _stderr = stderr;
    }

    /// <summary>
    /// Default constructor using Console.Out/Error.
    /// </summary>
    public ConsoleBindings() : this(Console.Out, Console.Error) { }

    [JSExport("log")]
    public void Log(JSValue[] args) => PrintArgs(args, _stdout);

    [JSExport("error")]
    public void Error(JSValue[] args) => PrintArgs(args, _stderr);

    [JSExport("warn")]
    public void Warn(JSValue[] args) => PrintArgs(args, _stderr);

    [JSExport("info")]
    public void Info(JSValue[] args) => PrintArgs(args, _stdout);

    [JSExport("debug")]
    public void Debug(JSValue[] args) => PrintArgs(args, _stdout);

    private static void PrintArgs(JSValue[] args, TextWriter writer)
    {
        if (args.Length == 0) { writer.WriteLine(); return; }

        var parts = new string[args.Length];
        for (int i = 0; i < args.Length; i++)
            parts[i] = FormatValue(args[i]);
        writer.WriteLine(string.Join(" ", parts));
    }

    private static string FormatValue(JSValue value)
    {
        if (value.IsNullOrUndefined) return value.ToStringJS();
        if (value.Type == JSType.Object && value.AsObject() is JSArray arr)
        {
            var items = new List<string>();
            for (int i = 0; i < arr.ArrayLength; i++)
                items.Add(FormatValue(arr.GetIndex(i)));
            return "[ " + string.Join(", ", items) + " ]";
        }
        return value.ToStringJS();
    }
}
