using System.Globalization;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// JavaScript Date object backed by DateTimeOffset.
/// Uses [JSExport] binding pattern for auto-discovery.
///
/// Note: In standard JS, Date() called as a function (not new) returns a string.
/// The binding system treats call and new identically, so Date() will construct
/// a Date object. This is an accepted limitation.
/// </summary>
[JSExport("Date")]
public class Date : JSObject
{
    private DateTimeOffset _dto;

    public Date(JSValue[] args)
    {
        if (args.Length == 0)
        {
            _dto = DateTimeOffset.Now;
            return;
        }

        if (args.Length == 1)
        {
            var arg = args[0];
            if (arg.Type == JSType.String)
            {
                if (DateTimeOffset.TryParse(arg.ToStringJS(), CultureInfo.InvariantCulture,
                        DateTimeStyles.None, out var dto))
                {
                    _dto = dto;
                    return;
                }
                _dto = DateTimeOffset.MinValue; // invalid date
                return;
            }
            var epochMs = arg.ToNumber();
            if (double.IsNaN(epochMs) || double.IsInfinity(epochMs))
                _dto = DateTimeOffset.MinValue;
            else
                _dto = DateTimeOffset.FromUnixTimeMilliseconds((long)epochMs)
                    .ToOffset(TimeZoneInfo.Local.BaseUtcOffset);
            return;
        }

        // Component constructor: new Date(year, month, day?, hours?, min?, sec?, ms?)
        var year = (int)args[0].ToNumber();
        var month = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var day = args.Length > 2 ? (int)args[2].ToNumber() : 1;
        var hours = args.Length > 3 ? (int)args[3].ToNumber() : 0;
        var minutes = args.Length > 4 ? (int)args[4].ToNumber() : 0;
        var seconds = args.Length > 5 ? (int)args[5].ToNumber() : 0;
        var ms = args.Length > 6 ? (int)args[6].ToNumber() : 0;
        if (year is >= 0 and <= 99) year += 1900;
        try
        {
            var local = TimeZoneInfo.Local.BaseUtcOffset;
            _dto = new DateTimeOffset(year, month + 1, day, hours, minutes, seconds, ms, local);
        }
        catch
        {
            _dto = DateTimeOffset.MinValue; // invalid date
        }
    }

    // --- Instance methods ---

    [JSIgnore]
    public double GetTimeValue() => _dto == DateTimeOffset.MinValue
        ? double.NaN
        : _dto.ToUnixTimeMilliseconds();

    [JSExport("getTime")]
    public JSValue GetTime() => JSNumber.Create(GetTimeValue());

    [JSExport("getFullYear")]
    public JSValue GetFullYear() => JSNumber.Create(_dto.Year);

    [JSExport("getMonth")]
    public JSValue GetMonth() => JSNumber.Create(_dto.Month - 1); // 0-indexed

    [JSExport("getDate")]
    public JSValue GetDate() => JSNumber.Create(_dto.Day);

    [JSExport("getDay")]
    public JSValue GetDay() => JSNumber.Create((int)_dto.DayOfWeek);

    [JSExport("getHours")]
    public JSValue GetHours() => JSNumber.Create(_dto.Hour);

    [JSExport("getMinutes")]
    public JSValue GetMinutes() => JSNumber.Create(_dto.Minute);

    [JSExport("getSeconds")]
    public JSValue GetSeconds() => JSNumber.Create(_dto.Second);

    [JSExport("getMilliseconds")]
    public JSValue GetMilliseconds() => JSNumber.Create(_dto.Millisecond);

    [JSExport("getTimezoneOffset")]
    public JSValue GetTimezoneOffset() => JSNumber.Create(-_dto.Offset.TotalMinutes);

    // --- UTC getters ---

    [JSExport("getUTCFullYear")]
    public JSValue GetUTCFullYear() => JSNumber.Create(_dto.UtcDateTime.Year);

    [JSExport("getUTCMonth")]
    public JSValue GetUTCMonth() => JSNumber.Create(_dto.UtcDateTime.Month - 1); // 0-indexed

    [JSExport("getUTCDate")]
    public JSValue GetUTCDate() => JSNumber.Create(_dto.UtcDateTime.Day);

    [JSExport("getUTCDay")]
    public JSValue GetUTCDay() => JSNumber.Create((int)_dto.UtcDateTime.DayOfWeek);

    [JSExport("getUTCHours")]
    public JSValue GetUTCHours() => JSNumber.Create(_dto.UtcDateTime.Hour);

    [JSExport("getUTCMinutes")]
    public JSValue GetUTCMinutes() => JSNumber.Create(_dto.UtcDateTime.Minute);

    [JSExport("getUTCSeconds")]
    public JSValue GetUTCSeconds() => JSNumber.Create(_dto.UtcDateTime.Second);

    [JSExport("getUTCMilliseconds")]
    public JSValue GetUTCMilliseconds() => JSNumber.Create(_dto.UtcDateTime.Millisecond);

    [JSExport("setFullYear")]
    public JSValue SetFullYear(JSValue[] args)
    {
        var year = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Year;
        var month = args.Length > 1 ? (int)args[1].ToNumber() + 1 : _dto.Month;
        var day = args.Length > 2 ? (int)args[2].ToNumber() : _dto.Day;
        _dto = new DateTimeOffset(year, month, day, _dto.Hour, _dto.Minute, _dto.Second, _dto.Millisecond, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("setMonth")]
    public JSValue SetMonth(JSValue[] args)
    {
        var month = args.Length > 0 ? (int)args[0].ToNumber() + 1 : _dto.Month;
        var day = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Day;
        _dto = new DateTimeOffset(_dto.Year, month, day, _dto.Hour, _dto.Minute, _dto.Second, _dto.Millisecond, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("setDate")]
    public JSValue SetDate(JSValue[] args)
    {
        var day = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Day;
        _dto = new DateTimeOffset(_dto.Year, _dto.Month, day, _dto.Hour, _dto.Minute, _dto.Second, _dto.Millisecond, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("setHours")]
    public JSValue SetHours(JSValue[] args)
    {
        var h = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Hour;
        var m = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Minute;
        var s = args.Length > 2 ? (int)args[2].ToNumber() : _dto.Second;
        var ms = args.Length > 3 ? (int)args[3].ToNumber() : _dto.Millisecond;
        _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, h, m, s, ms, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("setMinutes")]
    public JSValue SetMinutes(JSValue[] args)
    {
        var m = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Minute;
        var s = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Second;
        var ms = args.Length > 2 ? (int)args[2].ToNumber() : _dto.Millisecond;
        _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, _dto.Hour, m, s, ms, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("setSeconds")]
    public JSValue SetSeconds(JSValue[] args)
    {
        var s = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Second;
        var ms = args.Length > 1 ? (int)args[1].ToNumber() : _dto.Millisecond;
        _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, _dto.Hour, _dto.Minute, s, ms, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("setMilliseconds")]
    public JSValue SetMilliseconds(JSValue[] args)
    {
        var ms = args.Length > 0 ? (int)args[0].ToNumber() : _dto.Millisecond;
        _dto = new DateTimeOffset(_dto.Year, _dto.Month, _dto.Day, _dto.Hour, _dto.Minute, _dto.Second, ms, _dto.Offset);
        return JSNumber.Create(GetTimeValue());
    }

    [JSExport("toISOString")]
    public string ToISOString() =>
        _dto.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);

    [JSExport("toLocaleDateString")]
    public string ToLocaleDateString() => _dto.DateTime.ToShortDateString();

    [JSExport("toLocaleTimeString")]
    public string ToLocaleTimeString() => _dto.DateTime.ToShortTimeString();

    [JSExport("toLocaleString")]
    public string ToLocaleString() => _dto.DateTime.ToString();

    [JSExport("toString")]
    public string DateToString() =>
        _dto.ToString("ddd MMM dd yyyy HH:mm:ss 'GMT'zzz", CultureInfo.InvariantCulture);

    [JSExport("toDateString")]
    public string ToDateString() =>
        _dto.ToString("ddd MMM dd yyyy", CultureInfo.InvariantCulture);

    [JSExport("toTimeString")]
    public string ToTimeString() =>
        _dto.ToString("HH:mm:ss 'GMT'zzz", CultureInfo.InvariantCulture);

    [JSExport("toUTCString")]
    public string ToUTCString() =>
        _dto.ToUniversalTime().ToString("ddd, dd MMM yyyy HH:mm:ss 'GMT'", CultureInfo.InvariantCulture);

    [JSExport("toJSON")]
    public string ToJSON() =>
        _dto.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);

    [JSExport("valueOf")]
    public JSValue ValueOf() => JSNumber.Create(GetTimeValue());

    /// <summary>
    /// Date objects override ToPrimitive: "default" and "string" hints produce
    /// the string representation, while "number" produces the numeric valueOf.
    /// This matches the ES spec §20.4.4.45 (Date.prototype[@@toPrimitive]).
    /// </summary>
    public override JSValue ToPrimitive(string hint = "default")
    {
        if (hint == "number")
            return JSNumber.Create(GetTimeValue());
        // "default" and "string" both return the string form
        return JSValue.FromString(DateToString());
    }

    // --- Static methods (installed on the Date constructor) ---

    [JSExport("now")]
    public static double Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    [JSExport("parse")]
    public static double Parse(string str)
    {
        if (DateTimeOffset.TryParse(str, CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var dto))
            return dto.ToUnixTimeMilliseconds();
        return double.NaN;
    }

    [JSExport("UTC")]
    public static JSValue UTC(JSValue[] args)
    {
        var year = args.Length > 0 ? (int)args[0].ToNumber() : 1970;
        var month = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var day = args.Length > 2 ? (int)args[2].ToNumber() : 1;
        var hours = args.Length > 3 ? (int)args[3].ToNumber() : 0;
        var minutes = args.Length > 4 ? (int)args[4].ToNumber() : 0;
        var seconds = args.Length > 5 ? (int)args[5].ToNumber() : 0;
        var ms = args.Length > 6 ? (int)args[6].ToNumber() : 0;
        if (year is >= 0 and <= 99) year += 1900;
        try
        {
            var dto = new DateTimeOffset(year, month + 1, day, hours, minutes, seconds, ms, TimeSpan.Zero);
            return JSNumber.Create(dto.ToUnixTimeMilliseconds());
        }
        catch
        {
            return JSNumber.NaN;
        }
    }
}
