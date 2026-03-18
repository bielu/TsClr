namespace TsClr.Runtime.Builtins;

/// <summary>
/// The global console object.
/// Spec reference: 10-extensibility.md (binding provider pattern)
/// </summary>
public static class ConsoleObject
{
    public static JSObject Create()
    {
        var console = new JSObject();

        console.DefineMethod("log", (_, args) =>
        {
            PrintArgs(args, Console.Out);
            return JSValue.Undefined;
        });

        console.DefineMethod("error", (_, args) =>
        {
            PrintArgs(args, Console.Error);
            return JSValue.Undefined;
        });

        console.DefineMethod("warn", (_, args) =>
        {
            PrintArgs(args, Console.Error);
            return JSValue.Undefined;
        });

        console.DefineMethod("info", (_, args) =>
        {
            PrintArgs(args, Console.Out);
            return JSValue.Undefined;
        });

        console.DefineMethod("debug", (_, args) =>
        {
            PrintArgs(args, Console.Out);
            return JSValue.Undefined;
        });

        return console;
    }

    private static void PrintArgs(JSValue[] args, TextWriter writer)
    {
        if (args.Length == 0)
        {
            writer.WriteLine();
            return;
        }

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
