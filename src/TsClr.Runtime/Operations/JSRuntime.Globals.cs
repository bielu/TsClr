using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Operations;

/// <summary>Reads of names that the compiled code does not declare</summary>
public static partial class JSRuntime
{
    /// <summary>Throws a ReferenceError when there is no such global. <paramref name="slot"/>: see <see cref="InlineCache"/>.</summary>
    public static JSValue GetGlobal(string name, ref int slot)
    {
        var global = Realm.Current.GlobalObject;
        // undefined may also say that there is no such global, which is a ReferenceError; the value is not read again, a getter
        // runs once
        if (InlineCache.TryGet(global, name, ref slot, out var value) && (!value.IsUndefined || global.TsClrHas(name))) return value;
        return global.TsClrHas(name) ? global.TsClrGet(name) : throw new JSReferenceError($"{name} is not defined");
    }

    /// <summary>The operand of typeof, which accepts a name that does not exist</summary>
    public static JSValue GetGlobalOrUndefined(string name, ref int slot)
    {
        var global = Realm.Current.GlobalObject;
        return InlineCache.TryGet(global, name, ref slot, out var value) ? value : global.TsClrGet(name);
    }
}
