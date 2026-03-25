using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// RegExp constructor with RegExp.escape static method.
/// </summary>
public class RegExpConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var regExpCtor = new JSFunction(Call, Construct, "RegExp", 2);
        regExpCtor.DefineMethod("escape", Escape, 1);

        // Set up RegExp.prototype with getters for flags, source, global, etc.
        var proto = realm.CreateObject();
        proto.DefineMethod("test", (thisArg, a) =>
        {
            if (thisArg.AsObject() is JSRegExp re)
                return JSValue.FromBool(re.Test(a.Length > 0 ? a[0].ToStringJS() : ""));
            return JSValue.False;
        }, 1);
        proto.DefineMethod("exec", (thisArg, a) =>
        {
            if (thisArg.AsObject() is JSRegExp re)
                return re.Exec(a.Length > 0 ? a[0].ToStringJS() : "");
            return JSValue.Null;
        }, 1);
        proto.DefineMethod("toString", (thisArg, _) =>
        {
            if (thisArg.AsObject() is JSRegExp re)
                return JSValue.FromString($"/{re.Source}/{re.Flags}");
            return JSValue.FromString("/(?:)/");
        });

        // Accessor properties: flags, source, global, ignoreCase, multiline, sticky, unicode, dotAll
        void DefineGetter(string name, Func<JSRegExp, JSValue> getter)
        {
            var getterFn = new JSNativeFunction((thisArg, _) =>
                thisArg.AsObject() is JSRegExp re ? getter(re) : JSValue.Undefined);
            proto.DefineOwnProperty(name, new PropertyDescriptor
            {
                Getter = getterFn, Setter = null,
                Enumerable = false, Configurable = true
            });
        }
        DefineGetter("flags", re => JSValue.FromString(re.Flags));
        DefineGetter("source", re => JSValue.FromString(re.Source));
        DefineGetter("global", re => JSValue.FromBool(re.Flags.Contains('g')));
        DefineGetter("ignoreCase", re => JSValue.FromBool(re.Flags.Contains('i')));
        DefineGetter("multiline", re => JSValue.FromBool(re.Flags.Contains('m')));
        DefineGetter("sticky", re => JSValue.FromBool(re.Flags.Contains('y')));
        DefineGetter("unicode", re => JSValue.FromBool(re.Flags.Contains('u')));
        DefineGetter("dotAll", re => JSValue.FromBool(re.Flags.Contains('s')));

        regExpCtor.TsClrSet("prototype", proto);
        realm.GlobalObject.TsClrSet("RegExp", regExpCtor);
    }

    private static JSValue Call(JSValue thisArg, JSValue[] args)
    {
        return ConstructRegExp(args);
    }

    private static JSValue Construct(JSValue[] args, JSValue? newTarget)
    {
        return ConstructRegExp(args);
    }

    private static JSValue ConstructRegExp(JSValue[] args)
    {
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSRegExp srcRe)
        {
            // new RegExp(otherRegExp, flags?)
            var flags = args.Length > 1 && !args[1].IsNullOrUndefined ? args[1].ToStringJS() : srcRe.Flags;
            return new JSRegExp(srcRe.Source, flags);
        }
        var pattern = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";
        var f = args.Length > 1 && !args[1].IsNullOrUndefined ? args[1].ToStringJS() : "";
        return new JSRegExp(pattern, f);
    }

    private static JSValue Escape(JSValue thisArg, JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        return new JSString(System.Text.RegularExpressions.Regex.Escape(str));
    }
}
