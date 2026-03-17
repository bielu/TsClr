namespace TsClr.Runtime.Builtins;

public static class MathObject
{
    public static JSObject Create()
    {
        var math = new JSObject();

        // Constants
        math.Set(new JSString("PI"), new JSNumber(Math.PI));
        math.Set(new JSString("E"), new JSNumber(Math.E));
        math.Set(new JSString("LN10"), new JSNumber(Math.Log(10)));
        math.Set(new JSString("LN2"), new JSNumber(Math.Log(2)));
        math.Set(new JSString("LOG10E"), new JSNumber(Math.Log10(Math.E)));
        math.Set(new JSString("LOG2E"), new JSNumber(Math.Log2(Math.E)));
        math.Set(new JSString("SQRT1_2"), new JSNumber(Math.Sqrt(0.5)));
        math.Set(new JSString("SQRT2"), new JSNumber(Math.Sqrt(2)));

        // Methods
        math.DefineMethod("abs", (_, args) => new JSNumber(Math.Abs(Arg(args, 0))), 1);
        math.DefineMethod("ceil", (_, args) => new JSNumber(Math.Ceiling(Arg(args, 0))), 1);
        math.DefineMethod("floor", (_, args) => new JSNumber(Math.Floor(Arg(args, 0))), 1);
        math.DefineMethod("round", (_, args) => new JSNumber(Math.Round(Arg(args, 0), MidpointRounding.AwayFromZero)), 1);
        math.DefineMethod("trunc", (_, args) => new JSNumber(Math.Truncate(Arg(args, 0))), 1);
        math.DefineMethod("sign", (_, args) => new JSNumber(Math.Sign(Arg(args, 0))), 1);
        math.DefineMethod("sqrt", (_, args) => new JSNumber(Math.Sqrt(Arg(args, 0))), 1);
        math.DefineMethod("cbrt", (_, args) => new JSNumber(Math.Cbrt(Arg(args, 0))), 1);
        math.DefineMethod("pow", (_, args) => new JSNumber(Math.Pow(Arg(args, 0), Arg(args, 1))), 2);
        math.DefineMethod("log", (_, args) => new JSNumber(Math.Log(Arg(args, 0))), 1);
        math.DefineMethod("log2", (_, args) => new JSNumber(Math.Log2(Arg(args, 0))), 1);
        math.DefineMethod("log10", (_, args) => new JSNumber(Math.Log10(Arg(args, 0))), 1);
        math.DefineMethod("sin", (_, args) => new JSNumber(Math.Sin(Arg(args, 0))), 1);
        math.DefineMethod("cos", (_, args) => new JSNumber(Math.Cos(Arg(args, 0))), 1);
        math.DefineMethod("tan", (_, args) => new JSNumber(Math.Tan(Arg(args, 0))), 1);
        math.DefineMethod("asin", (_, args) => new JSNumber(Math.Asin(Arg(args, 0))), 1);
        math.DefineMethod("acos", (_, args) => new JSNumber(Math.Acos(Arg(args, 0))), 1);
        math.DefineMethod("atan", (_, args) => new JSNumber(Math.Atan(Arg(args, 0))), 1);
        math.DefineMethod("atan2", (_, args) => new JSNumber(Math.Atan2(Arg(args, 0), Arg(args, 1))), 2);

        math.DefineMethod("max", (_, args) =>
        {
            if (args.Length == 0) return JSNumber.NegativeInfinity;
            double result = double.NegativeInfinity;
            foreach (var a in args)
            {
                var n = a.ToNumber();
                if (double.IsNaN(n)) return JSNumber.NaN;
                if (n > result) result = n;
            }
            return new JSNumber(result);
        });

        math.DefineMethod("min", (_, args) =>
        {
            if (args.Length == 0) return JSNumber.PositiveInfinity;
            double result = double.PositiveInfinity;
            foreach (var a in args)
            {
                var n = a.ToNumber();
                if (double.IsNaN(n)) return JSNumber.NaN;
                if (n < result) result = n;
            }
            return new JSNumber(result);
        });

        var rng = new Random();
        math.DefineMethod("random", (_, _) => new JSNumber(rng.NextDouble()));

        math.DefineMethod("clz32", (_, args) =>
        {
            var n = args.Length > 0 ? (uint)(int)args[0].ToNumber() : 0u;
            if (n == 0) return new JSNumber(32);
            return new JSNumber(System.Numerics.BitOperations.LeadingZeroCount(n));
        }, 1);

        math.DefineMethod("imul", (_, args) =>
        {
            var a = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var b = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            return new JSNumber(a * b);
        }, 2);

        math.DefineMethod("fround", (_, args) =>
        {
            var n = args.Length > 0 ? args[0].ToNumber() : double.NaN;
            return new JSNumber((float)n);
        }, 1);

        math.DefineMethod("hypot", (_, args) =>
        {
            if (args.Length == 0) return new JSNumber(0);
            double sum = 0;
            foreach (var a in args)
            {
                var n = a.ToNumber();
                if (double.IsInfinity(n)) return JSNumber.PositiveInfinity;
                sum += n * n;
            }
            return new JSNumber(Math.Sqrt(sum));
        });

        // Math.sumPrecise — Kahan compensated summation on an iterable of numbers
        math.DefineMethod("sumPrecise", (_, args) =>
        {
            if (args.Length == 0) return new JSNumber(0);
            var iterable = args[0];

            // Kahan summation
            double sum = 0.0;
            double c = 0.0; // compensation

            // Support arrays and iterables with next()
            if (iterable is JSArray arr)
            {
                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var y = arr.GetIndex(i).ToNumber() - c;
                    var t = sum + y;
                    c = (t - sum) - y;
                    sum = t;
                }
            }
            else if (iterable is JSObject obj && obj.Has(new JSString("next")))
            {
                while (true)
                {
                    var result = iterable.Get(new JSString("next")).Call(iterable, []);
                    if (result.Get(new JSString("done")).ToBoolean()) break;
                    var y = result.Get(new JSString("value")).ToNumber() - c;
                    var t = sum + y;
                    c = (t - sum) - y;
                    sum = t;
                }
            }

            return new JSNumber(sum);
        }, 1);

        return math;
    }

    private static double Arg(JSValue[] args, int index)
        => index < args.Length ? args[index].ToNumber() : double.NaN;
}
