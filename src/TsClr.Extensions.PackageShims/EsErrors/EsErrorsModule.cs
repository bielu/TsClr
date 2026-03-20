using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.EsErrors;

/// <summary>
/// Built-in compatible implementations of the 'es-errors' npm package family.
/// These re-export the standard Error constructors.
/// </summary>
[JSExport(Module = "es-errors")]
public static class EsErrors
{
    [JSExport("default")]
    public static JSValue GetError() => Realm.Current.GlobalObject.TsClrGet("Error");
}

[JSExport(Module = "es-errors/type")]
public static class EsErrorsType
{
    [JSExport("default")]
    public static JSValue GetTypeError() => Realm.Current.GlobalObject.TsClrGet("TypeError");
}

[JSExport(Module = "es-errors/range")]
public static class EsErrorsRange
{
    [JSExport("default")]
    public static JSValue GetRangeError() => Realm.Current.GlobalObject.TsClrGet("RangeError");
}

[JSExport(Module = "es-errors/syntax")]
public static class EsErrorsSyntax
{
    [JSExport("default")]
    public static JSValue GetSyntaxError() => Realm.Current.GlobalObject.TsClrGet("SyntaxError");
}

[JSExport(Module = "es-errors/ref")]
public static class EsErrorsRef
{
    [JSExport("default")]
    public static JSValue GetReferenceError() => Realm.Current.GlobalObject.TsClrGet("ReferenceError");
}

[JSExport(Module = "es-errors/eval")]
public static class EsErrorsEval
{
    [JSExport("default")]
    public static JSValue GetEvalError() => Realm.Current.GlobalObject.TsClrGet("EvalError");
}

[JSExport(Module = "es-errors/uri")]
public static class EsErrorsUri
{
    [JSExport("default")]
    public static JSValue GetURIError() => Realm.Current.GlobalObject.TsClrGet("URIError");
}
