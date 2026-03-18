using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Node;

/// <summary>
/// Argument validation helpers for Node.js module implementations.
/// Reduces boilerplate for common "extract required string arg" pattern.
/// </summary>
internal static class Args
{
    public static string RequireString(JSValue[] args, int index, string name)
    {
        if (args.Length <= index || args[index].IsNullOrUndefined)
            throw new JSTypeError($"{name} required");
        return args[index].ToStringJS();
    }

    public static string OptionalString(JSValue[] args, int index, string defaultValue = "")
    {
        if (args.Length <= index || args[index].IsNullOrUndefined)
            return defaultValue;
        return args[index].ToStringJS();
    }
}
