using System.Globalization;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Full JavaScript Date object backed by DateTimeOffset.
/// </summary>
public class JSDate : JSObject
{
    private DateTimeOffset _dto;

    public JSDate(DateTimeOffset dto)
    {
        _dto = dto;
        InstallMethods();
    }

    public JSDate(double epochMs)
    {
        if (double.IsNaN(epochMs) || double.IsInfinity(epochMs))
            _dto = DateTimeOffset.MinValue; // invalid date
        else
            _dto = DateTimeOffset.FromUnixTimeMilliseconds((long)epochMs).ToOffset(TimeZoneInfo.Local.BaseUtcOffset);
        InstallMethods();
    }

    public double GetTime() => _dto == DateTimeOffset.MinValue
        ? double.NaN
        : _dto.ToUnixTimeMilliseconds();

    private void InstallMethods()
    {
        DefineMethod("getTime", (_, __) => JSNumber.Create(GetTime()));
        DefineMethod("getFullYear", (_, __) => JSNumber.Create(_dto.Year));
        DefineMethod("getMonth", (_, __) => JSNumber.Create(_dto.Month - 1)); // 0-indexed
        DefineMethod("getDate", (_, __) => JSNumber.Create(_dto.Day));
        DefineMethod("getDay", (_, __) => JSNumber.Create((int)_dto.DayOfWeek));
        DefineMethod("getHours", (_, __) => JSNumber.Create(_dto.Hour));
        DefineMethod("getMinutes", (_, __) => JSNumber.Create(_dto.Minute));
        DefineMethod("getSeconds", (_, __) => JSNumber.Create(_dto.Second));
        DefineMethod("getMilliseconds", (_, __) => JSNumber.Create(_dto.Millisecond));
        DefineMethod("getTimezoneOffset", (_, __) =>
            JSNumber.Create(-_dto.Offset.TotalMinutes));

        DefineMethod("setFullYear", (_, args) =>
        {
            var year = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Year;
            var month = args.Length > 1 ? (int)args[1].ToNumber() + 1 : _dto.Month;
            var day = args.Length > 2 ? (int)args[2].ToNumber() : _dto.Day;
            _dto = new DateTimeOffset(year, month, day, _dto.Hour, _dto.Minute, _dto.Second, _dto.Millisecond, _dto.Offset);
            return JSNumber.Create(GetTime());
        });
        DefineMethod("setMonth", (_, args) =>
        {
            var month = args.Length > 0 ? (int)args[0].ToNumber() + 1 : _dto.Month;
            var day = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Day;
            _dto = new DateTimeOffset(_dto.Year, month, day, _dto.Hour, _dto.Minute, _dto.Second, _dto.Millisecond, _dto.Offset);
            return JSNumber.Create(GetTime());
        });
        DefineMethod("setDate", (_, args) =>
        {
            var day = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Day;
            _dto = new DateTimeOffset(_dto.Year, _dto.Month, day, _dto.Hour, _dto.Minute, _dto.Second, _dto.Millisecond, _dto.Offset);
            return JSNumber.Create(GetTime());
        });
        DefineMethod("setHours", (_, args) =>
        {
            var h = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Hour;
            var m = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Minute;
            var s = args.Length > 2 ? (int)args[2].ToNumber() : _dto.Second;
            var ms = args.Length > 3 ? (int)args[3].ToNumber() : _dto.Millisecond;
            _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, h, m, s, ms, _dto.Offset);
            return JSNumber.Create(GetTime());
        });
        DefineMethod("setMinutes", (_, args) =>
        {
            var m = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Minute;
            var s = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Second;
            var ms = args.Length > 2 ? (int)args[2].ToNumber() : _dto.Millisecond;
            _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, _dto.Hour, m, s, ms, _dto.Offset);
            return JSNumber.Create(GetTime());
        });
        DefineMethod("setSeconds", (_, args) =>
        {
            var s = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Second;
            var ms = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Millisecond;
            _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, _dto.Hour, _dto.Minute, s, ms, _dto.Offset);
            return JSNumber.Create(GetTime());
        });
        DefineMethod("setMilliseconds", (_, args) =>
        {
            var ms = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Millisecond;
            _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, _dto.Hour, _dto.Minute, _dto.Second, ms, _dto.Offset);
            return JSNumber.Create(GetTime());
        });

        DefineMethod("toISOString", (_, __) =>
            new JSString(_dto.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture)));
        DefineMethod("toLocaleDateString", (_, __) =>
            new JSString(_dto.DateTime.ToShortDateString()));
        DefineMethod("toLocaleTimeString", (_, __) =>
            new JSString(_dto.DateTime.ToShortTimeString()));
        DefineMethod("toLocaleString", (_, __) =>
            new JSString(_dto.DateTime.ToString()));
        DefineMethod("toString", (_, __) =>
            new JSString(_dto.ToString("ddd MMM dd yyyy HH:mm:ss 'GMT'zzz", CultureInfo.InvariantCulture)));
        DefineMethod("toDateString", (_, __) =>
            new JSString(_dto.ToString("ddd MMM dd yyyy", CultureInfo.InvariantCulture)));
        DefineMethod("toTimeString", (_, __) =>
            new JSString(_dto.ToString("HH:mm:ss 'GMT'zzz", CultureInfo.InvariantCulture)));
        DefineMethod("toUTCString", (_, __) =>
            new JSString(_dto.ToUniversalTime().ToString("ddd, dd MMM yyyy HH:mm:ss 'GMT'", CultureInfo.InvariantCulture)));
        DefineMethod("toJSON", (_, __) =>
            new JSString(_dto.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture)));
        DefineMethod("valueOf", (_, __) => JSNumber.Create(GetTime()));
    }

    public override string ToStringJS() =>
        _dto.ToString("ddd MMM dd yyyy HH:mm:ss 'GMT'zzz", CultureInfo.InvariantCulture);

    public double ToNumber() => GetTime();

    public override JSValue ToPrimitive(string hint = "default")
    {
        if (hint == "number")
            return JSNumber.Create(GetTime());
        return JSValue.FromString(ToStringJS());
    }
}

public static class DateConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var ctor = new JSFunction(
            // Date() called as function returns string
            (_, args) =>
            {
                if (args.Length == 0)
                    return new JSString(new JSDate(DateTimeOffset.Now).ToStringJS());
                return CreateDate(args);
            },
            // new Date(...)
            (args, _) => CreateDate(args),
            "Date", 7
        );

        ctor.DefineMethod("now", (_, __) =>
            JSNumber.Create(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()), 0);

        ctor.DefineMethod("parse", (_, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "";
            if (DateTimeOffset.TryParse(str, CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var dto))
                return JSNumber.Create(dto.ToUnixTimeMilliseconds());
            return JSNumber.NaN;
        }, 1);

        ctor.DefineMethod("UTC", (_, args) =>
        {
            var year = args.Length > 0 ? (int)args[0].ToNumber() : 1970;
            var month = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            var day = args.Length > 2 ? (int)args[2].ToNumber() : 1;
            var hours = args.Length > 3 ? (int)args[3].ToNumber() : 0;
            var minutes = args.Length > 4 ? (int)args[4].ToNumber() : 0;
            var seconds = args.Length > 5 ? (int)args[5].ToNumber() : 0;
            var ms = args.Length > 6 ? (int)args[6].ToNumber() : 0;
            if (year >= 0 && year <= 99) year += 1900;
            try
            {
                var dto = new DateTimeOffset(year, month + 1, day, hours, minutes, seconds, ms, TimeSpan.Zero);
                return JSNumber.Create(dto.ToUnixTimeMilliseconds());
            }
            catch
            {
                return JSNumber.NaN;
            }
        });

        realm.GlobalObject.Set("Date", ctor);
    }

    private static JSValue CreateDate(JSValue[] args)
    {
        if (args.Length == 0)
            return new JSDate(DateTimeOffset.Now);

        if (args.Length == 1)
        {
            var arg = args[0];
            if (arg.Type == JSType.String)
            {
                if (DateTimeOffset.TryParse(arg.ToStringJS(), CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var dto))
                    return new JSDate(dto);
                return new JSDate(double.NaN);
            }
            return new JSDate(arg.ToNumber());
        }

        // Component constructor
        var year = (int)args[0].ToNumber();
        var month = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var day = args.Length > 2 ? (int)args[2].ToNumber() : 1;
        var hours = args.Length > 3 ? (int)args[3].ToNumber() : 0;
        var minutes = args.Length > 4 ? (int)args[4].ToNumber() : 0;
        var seconds = args.Length > 5 ? (int)args[5].ToNumber() : 0;
        var ms = args.Length > 6 ? (int)args[6].ToNumber() : 0;
        if (year >= 0 && year <= 99) year += 1900;
        try
        {
            var local = TimeZoneInfo.Local.BaseUtcOffset;
            var dto = new DateTimeOffset(year, month + 1, day, hours, minutes, seconds, ms, local);
            return new JSDate(dto);
        }
        catch
        {
            return new JSDate(double.NaN);
        }
    }
}
