using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

public class StructuredCloneSetup : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        realm.GlobalObject.DefineMethod("structuredClone", StructuredCloneEntry, 1);
    }

    public static JSValue StructuredCloneEntry(JSValue _, JSValue[] args)
    {
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        return Clone(value, new Dictionary<JSObject, JSObject>());
    }

    private static JSValue Clone(JSValue value, Dictionary<JSObject, JSObject> visited)
    {
        if (value.Type != JSType.Object || value.IsNullOrUndefined) return value;
        var obj = value.AsObject();
        if (visited.TryGetValue(obj, out var existing)) return JSValue.FromObject(existing);

        var realm = Realm.Current;

        if (obj is JSArray srcArr)
        {
            var newArr = realm.CreateArray();
            visited[obj] = newArr;
            for (int i = 0; i < srcArr.ArrayLength; i++)
                newArr.Push(Clone(srcArr.GetIndex(i), visited));
            foreach (var key in srcArr.OwnPropertyKeys())
            {
                if (uint.TryParse(key, out _) || key == "length") continue;
                var desc = srcArr.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    newArr.TsClrSet(key, Clone(desc.Value ?? JSValue.Undefined, visited));
            }
            return JSValue.FromObject(newArr);
        }

        var clone = realm.CreateObject();
        visited[obj] = clone;
        foreach (var key in obj.OwnPropertyKeys())
        {
            var desc = obj.GetOwnPropertyDescriptor(key);
            if (desc != null && desc.Enumerable && desc.IsDataDescriptor)
                clone.TsClrSet(key, Clone(desc.Value ?? JSValue.Undefined, visited));
        }
        return JSValue.FromObject(clone);
    }
}
