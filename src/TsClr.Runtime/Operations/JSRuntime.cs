namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript abstract operations.
/// Spec reference: 04-ecmascript-semantics.md, 05-code-generation.md
/// </summary>
public static class JSRuntime
{
    // === Addition (ES §13.15.3 — the most complex operator) ===
    public static JSValue Add(JSValue lhs, JSValue rhs)
    {
        if (lhs is JSBigInt la && rhs is JSBigInt ra) return JSBigInt.Add(la, ra);

        var lprim = lhs.ToPrimitive();
        var rprim = rhs.ToPrimitive();

        if (lprim.Type == JSType.String || rprim.Type == JSType.String)
            return new JSString(lprim.ToStringJS() + rprim.ToStringJS());

        return new JSNumber(lprim.ToNumber() + rprim.ToNumber());
    }

    public static JSValue Subtract(JSValue lhs, JSValue rhs)
    {
        if (lhs is JSBigInt la && rhs is JSBigInt ra) return JSBigInt.Subtract(la, ra);
        return new JSNumber(lhs.ToNumber() - rhs.ToNumber());
    }

    public static JSValue Multiply(JSValue lhs, JSValue rhs)
    {
        if (lhs is JSBigInt la && rhs is JSBigInt ra) return JSBigInt.Multiply(la, ra);
        return new JSNumber(lhs.ToNumber() * rhs.ToNumber());
    }

    public static JSValue Divide(JSValue lhs, JSValue rhs)
    {
        if (lhs is JSBigInt la && rhs is JSBigInt ra) return JSBigInt.Divide(la, ra);
        return new JSNumber(lhs.ToNumber() / rhs.ToNumber());
    }

    public static JSValue Remainder(JSValue lhs, JSValue rhs)
    {
        if (lhs is JSBigInt la && rhs is JSBigInt ra) return JSBigInt.Remainder(la, ra);
        return new JSNumber(lhs.ToNumber() % rhs.ToNumber());
    }

    public static JSValue Exponentiate(JSValue lhs, JSValue rhs)
    {
        if (lhs is JSBigInt la && rhs is JSBigInt ra) return JSBigInt.Exponentiate(la, ra);
        return new JSNumber(Math.Pow(lhs.ToNumber(), rhs.ToNumber()));
    }

    // === Unary ===
    public static JSValue UnaryMinus(JSValue operand)
    {
        if (operand is JSBigInt b) return JSBigInt.Negate(b);
        return new JSNumber(-operand.ToNumber());
    }

    public static JSValue UnaryPlus(JSValue operand)
        => new JSNumber(operand.ToNumber());

    public static JSValue LogicalNot(JSValue operand)
        => JSValue.FromBool(!operand.ToBoolean());

    public static JSValue BitwiseNot(JSValue operand)
        => new JSNumber(~ToInt32(operand));

    public static JSValue TypeOf(JSValue value)
    {
        return new JSString(value.Type switch
        {
            JSType.Undefined => "undefined",
            JSType.Null => "object",  // yes, typeof null === "object"
            JSType.Boolean => "boolean",
            JSType.Number => "number",
            JSType.String => "string",
            JSType.Symbol => "symbol",
            JSType.BigInt => "bigint",
            JSType.Object when value.IsCallable => "function",
            JSType.Object => "object",
            _ => "undefined"
        });
    }

    // === Comparison (ES §7.2.14 — Abstract Relational Comparison) ===
    public static JSValue LessThan(JSValue x, JSValue y)
    {
        if (x is JSBigInt bx && y is JSBigInt by) return JSValue.FromBool(JSBigInt.LessThan(bx, by));

        var px = x.ToPrimitive("number");
        var py = y.ToPrimitive("number");

        if (px.Type == JSType.String && py.Type == JSType.String)
            return JSValue.FromBool(string.Compare(px.ToStringJS(), py.ToStringJS(), StringComparison.Ordinal) < 0);

        var nx = px.ToNumber();
        var ny = py.ToNumber();
        if (double.IsNaN(nx) || double.IsNaN(ny)) return JSValue.Undefined;
        return JSValue.FromBool(nx < ny);
    }

    public static JSValue GreaterThan(JSValue x, JSValue y)
        => LessThan(y, x);

    public static JSValue LessThanOrEqual(JSValue x, JSValue y)
    {
        var result = GreaterThan(x, y);
        if (result == JSValue.Undefined) return JSValue.False;
        return JSValue.FromBool(!result.ToBoolean());
    }

    public static JSValue GreaterThanOrEqual(JSValue x, JSValue y)
    {
        var result = LessThan(x, y);
        if (result == JSValue.Undefined) return JSValue.False;
        return JSValue.FromBool(!result.ToBoolean());
    }

    // === Equality (ES §7.2.15 — Abstract Equality) ===
    public static bool AbstractEquals(JSValue x, JSValue y)
    {
        if (x.Type == y.Type) return StrictEquals(x, y);

        // null == undefined (and vice versa)
        if (x.IsNullOrUndefined && y.IsNullOrUndefined) return true;

        // Number comparisons with type coercion
        if (x.Type == JSType.Number && y.Type == JSType.String)
            return StrictEquals(x, new JSNumber(y.ToNumber()));
        if (x.Type == JSType.String && y.Type == JSType.Number)
            return StrictEquals(new JSNumber(x.ToNumber()), y);

        if (x.Type == JSType.Boolean)
            return AbstractEquals(new JSNumber(x.ToNumber()), y);
        if (y.Type == JSType.Boolean)
            return AbstractEquals(x, new JSNumber(y.ToNumber()));

        if ((x.Type == JSType.String || x.Type == JSType.Number) && y.Type == JSType.Object)
            return AbstractEquals(x, y.ToPrimitive());
        if (x.Type == JSType.Object && (y.Type == JSType.String || y.Type == JSType.Number))
            return AbstractEquals(x.ToPrimitive(), y);

        return false;
    }

    // === Strict Equality (ES §7.2.16) ===
    public static bool StrictEquals(JSValue x, JSValue y)
    {
        if (x.Type != y.Type) return false;

        return x.Type switch
        {
            JSType.Undefined => true,
            JSType.Null => true,
            JSType.Boolean => x.ToBoolean() == y.ToBoolean(),
            JSType.Number => StrictNumberEquals(((JSNumber)x).Value, ((JSNumber)y).Value),
            JSType.String => ((JSString)x).Value == ((JSString)y).Value,
            JSType.BigInt => x is JSBigInt bx && y is JSBigInt by && JSBigInt.Equal(bx, by),
            JSType.Object => ReferenceEquals(x, y),
            _ => ReferenceEquals(x, y)
        };
    }

    private static bool StrictNumberEquals(double x, double y)
    {
        if (double.IsNaN(x) || double.IsNaN(y)) return false;
        return x == y; // handles +0 == -0
    }

    // === Bitwise operations ===
    public static JSValue BitwiseAnd(JSValue lhs, JSValue rhs)
        => new JSNumber(ToInt32(lhs) & ToInt32(rhs));

    public static JSValue BitwiseOr(JSValue lhs, JSValue rhs)
        => new JSNumber(ToInt32(lhs) | ToInt32(rhs));

    public static JSValue BitwiseXor(JSValue lhs, JSValue rhs)
        => new JSNumber(ToInt32(lhs) ^ ToInt32(rhs));

    public static JSValue LeftShift(JSValue lhs, JSValue rhs)
        => new JSNumber(ToInt32(lhs) << (ToInt32(rhs) & 0x1F));

    public static JSValue SignedRightShift(JSValue lhs, JSValue rhs)
        => new JSNumber(ToInt32(lhs) >> (ToInt32(rhs) & 0x1F));

    public static JSValue UnsignedRightShift(JSValue lhs, JSValue rhs)
        => new JSNumber((uint)ToInt32(lhs) >> (ToInt32(rhs) & 0x1F));

    // === Type conversion helpers (ES §7.1) ===
    public static int ToInt32(JSValue value)
    {
        var n = value.ToNumber();
        if (double.IsNaN(n) || double.IsInfinity(n) || n == 0) return 0;
        return (int)(long)n;
    }

    public static uint ToUint32(JSValue value)
        => (uint)ToInt32(value);

    public static bool ToBoolean(JSValue value)
        => value.ToBoolean();

    public static double ToNumber(JSValue value)
        => value.ToNumber();

    public static string ToString(JSValue value)
        => value.ToStringJS();

    // === Spread helpers ===
    public static void SpreadIntoArray(JSArray target, JSValue source)
    {
        if (source is JSArray srcArr)
        {
            for (int i = 0; i < srcArr.ArrayLength; i++)
                target.Push(srcArr.GetIndex(i));
        }
    }

    public static JSValue[] ArrayToArgs(JSArray arr)
    {
        var result = new JSValue[arr.ArrayLength];
        for (int i = 0; i < arr.ArrayLength; i++)
            result[i] = arr.GetIndex(i);
        return result;
    }

    // === Accessor properties (getters/setters) ===
    public static void DefineAccessor(JSValue obj, string name, JSValue getter, JSValue setter)
    {
        if (obj is JSObject jsObj)
        {
            var desc = new PropertyDescriptor
            {
                Enumerable = true,
                Configurable = true,
            };
            if (getter is JSFunction getterFn) desc.Getter = getterFn;
            if (setter is JSFunction setterFn) desc.Setter = setterFn;
            jsObj.DefineOwnProperty(name, desc);
        }
    }

    // === Rest parameters ===
    public static JSValue CreateRestArray(JSValue[] args, int startIndex)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        for (int i = startIndex; i < args.Length; i++)
            arr.Push(args[i]);
        return arr;
    }

    // === For-in: get enumerable own keys ===
    public static JSValue GetOwnKeys(JSValue obj)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        if (obj is JSObject jsObj)
        {
            foreach (var key in jsObj.OwnPropertyKeys())
            {
                var desc = jsObj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    arr.Push(new JSString(key));
            }
        }
        return arr;
    }

    // === Object rest destructuring: copy all properties except excluded keys ===
    public static JSValue ObjectRest(JSValue source, JSValue excludeKeys)
    {
        var realm = Environment.Realm.Current;
        var result = realm.CreateObject();
        if (source is JSObject sourceObj)
        {
            // Build a set of keys to exclude
            var exclude = new System.Collections.Generic.HashSet<string>();
            if (excludeKeys is JSArray exArr)
            {
                for (int i = 0; i < (int)exArr.Get(new JSString("length")).ToNumber(); i++)
                {
                    var key = exArr.Get(new JSNumber(i));
                    exclude.Add(key.ToStringJS());
                }
            }

            foreach (var key in sourceObj.OwnPropertyKeys())
            {
                if (exclude.Contains(key)) continue;
                var desc = sourceObj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    result.Set(new JSString(key), desc.Value ?? JSValue.Undefined);
            }
        }
        return result;
    }

    // === Iterator protocol for for-of ===
    public static JSValue GetIterator(JSValue iterable)
    {
        // Check for Symbol.iterator method first
        var symbolIteratorMethod = iterable.Get(JSSymbol.Iterator);
        if (symbolIteratorMethod.IsCallable)
        {
            return symbolIteratorMethod.Call(iterable, []);
        }

        var nextMethod = iterable.Get(new JSString("next"));
        if (nextMethod.IsCallable) return iterable;

        if (iterable is JSArray arr)
        {
            var realm = Environment.Realm.Current;
            int index = 0;
            var iter = realm.CreateObject();
            iter.DefineMethod("next", (_, __) =>
            {
                var result = realm.CreateObject();
                if (index < arr.ArrayLength)
                {
                    result.Set(new JSString("value"), arr.GetIndex(index++));
                    result.Set(new JSString("done"), JSValue.False);
                }
                else
                {
                    result.Set(new JSString("value"), JSValue.Undefined);
                    result.Set(new JSString("done"), JSValue.True);
                }
                return result;
            });
            return iter;
        }

        throw new JSTypeError($"{iterable.ToStringJS()} is not iterable");
    }

    // === Object property copying (for class inheritance super() calls) ===
    public static void CopyProperties(JSObject target, JSValue source)
    {
        if (source is JSObject sourceObj)
        {
            foreach (var entry in sourceObj.OwnPropertyEntries())
            {
                target.DefineOwnProperty(entry.Key, new PropertyDescriptor
                {
                    Value = entry.Value.Value,
                    Writable = entry.Value.Writable,
                    Enumerable = entry.Value.Enumerable,
                    Configurable = entry.Value.Configurable,
                    Getter = entry.Value.Getter,
                    Setter = entry.Value.Setter,
                });
            }
        }
    }

    // === instanceof (ES §7.3.22) ===
    public static bool InstanceOf(JSValue obj, JSValue constructor)
    {
        if (!constructor.IsCallable)
            throw new JSTypeError("Right-hand side of instanceof is not callable");

        // Walk prototype chain
        if (obj.Type != JSType.Object) return false;

        var proto = constructor.Get(new JSString("prototype"));
        if (proto.Type != JSType.Object)
            throw new JSTypeError("Function has non-object prototype in instanceof check");

        var current = obj is JSObject jsObj ? jsObj.Prototype : null;
        while (current != null && !current.IsNullOrUndefined)
        {
            if (ReferenceEquals(current, proto)) return true;
            current = current is JSObject co ? co.Prototype : null;
        }

        return false;
    }
}
