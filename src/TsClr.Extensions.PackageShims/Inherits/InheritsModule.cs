using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.Inherits;

/// <summary>
/// Built-in compatible implementation of 'inherits' npm package.
///   inherits(ChildCtor, ParentCtor)
/// </summary>
[JSExport(Module = "inherits")]
public static class InheritsModule
{
    [JSExport("default")]
    public static JSValue Inherits(JSValue[] args)
    {
        if (args.Length < 2) return JSValue.Undefined;
        var ctor = args[0];
        var superCtor = args[1];

        if (!ctor.IsCallable || !superCtor.IsCallable) return JSValue.Undefined;

        // Set ctor.prototype = Object.create(superCtor.prototype)
        var superProto = superCtor.TsClrGet("prototype");
        if (superProto.IsObject)
        {
            var newProto = Realm.Current.CreateObject();
            newProto.Prototype = superProto.AsObject();
            newProto.TsClrSet("constructor", ctor);
            ctor.AsObject().TsClrSet("prototype", newProto);
        }

        // Set ctor.super_ = superCtor
        ctor.AsObject().TsClrSet("super_", superCtor);

        return JSValue.Undefined;
    }
}
