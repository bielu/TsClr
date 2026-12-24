using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// f.call(thisArg, ...) in the compiled code: the method is looked up first, as always; when it is Function.prototype.call
/// itself, f is called at once, without the call of call and the array of its arguments.
/// </summary>
public static partial class JSRuntime
{
    private static bool IsFunctionCall(JSValue method) => method.IsObject && method.AsObject() is JSFunction { IsFunctionPrototypeCall: true };

    public static JSValue CallViaCall1(JSValue method, JSValue target, JSValue thisArg)
        => IsFunctionCall(method) ? target.Call(thisArg) : JSValue.CallFunc1(method, target, thisArg);

    public static JSValue CallViaCall2(JSValue method, JSValue target, JSValue thisArg, JSValue a0)
        => IsFunctionCall(method) ? target.Call(thisArg, a0) : JSValue.CallFunc2(method, target, thisArg, a0);

    public static JSValue CallViaCall3(JSValue method, JSValue target, JSValue thisArg, JSValue a0, JSValue a1)
        => IsFunctionCall(method) ? target.Call(thisArg, a0, a1) : JSValue.CallFunc3(method, target, thisArg, a0, a1);

    public static JSValue CallViaCall4(JSValue method, JSValue target, JSValue thisArg, JSValue a0, JSValue a1, JSValue a2)
        => IsFunctionCall(method) ? target.Call(thisArg, a0, a1, a2) : JSValue.CallFunc4(method, target, thisArg, a0, a1, a2);

    public static JSValue CallViaCall5(JSValue method, JSValue target, JSValue thisArg, JSValue a0, JSValue a1, JSValue a2, JSValue a3)
        => IsFunctionCall(method) ? target.Call(thisArg, a0, a1, a2, a3) : JSValue.CallFunc5(method, target, thisArg, a0, a1, a2, a3);
}
