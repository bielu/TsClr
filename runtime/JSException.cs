namespace TsClr.Runtime;

/// <summary>
/// .NET exception wrapping a JavaScript thrown value.
/// Spec reference: 03-runtime-library.md §7
/// </summary>
public class JSException : Exception
{
    public JSValue ErrorValue { get; }

    public JSException(JSValue value) : base(value.ToStringJS())
    {
        ErrorValue = value;
    }
}

public class JSTypeError : JSException
{
    public JSTypeError(string message) : base(new JSString(message)) { }
}

public class JSReferenceError : JSException
{
    public JSReferenceError(string message) : base(new JSString(message)) { }
}

public class JSRangeError : JSException
{
    public JSRangeError(string message) : base(new JSString(message)) { }
}

public class JSSyntaxError : JSException
{
    public JSSyntaxError(string message) : base(new JSString(message)) { }
}
