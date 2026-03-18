namespace TsClr.Runtime.CilBinding;

/// <summary>
/// .NET exception wrapping a JavaScript thrown value.
/// Spec reference: 03-runtime-library.md §7
/// </summary>
public class JSException(JSValue value) : Exception(value.ToStringJS())
{
    public JSValue ErrorValue { get; } = value;
}

public class JSTypeError(string message) : JSException(new JSString(message));
public class JSReferenceError(string message) : JSException(new JSString(message));
public class JSRangeError(string message) : JSException(new JSString(message));
public class JSSyntaxError(string message) : JSException(new JSString(message));
