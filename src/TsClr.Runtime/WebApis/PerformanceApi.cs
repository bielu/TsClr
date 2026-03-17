using System.Diagnostics;
using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class PerformanceApi
{
    private static readonly long StartTimestamp = Stopwatch.GetTimestamp();
    private static readonly double StartEpochMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private static readonly Dictionary<string, double> Marks = new();
    private static readonly List<JSObject> Entries = new();

    public static void Install(Realm realm)
    {
        var perf = realm.CreateObject();

        perf.Set(new JSString("timeOrigin"), new JSNumber(StartEpochMs));

        perf.DefineMethod("now", (_, __) =>
        {
            var elapsed = Stopwatch.GetTimestamp() - StartTimestamp;
            var ms = (double)elapsed / Stopwatch.Frequency * 1000.0;
            return new JSNumber(ms);
        }, 0);

        perf.DefineMethod("mark", (_, args) =>
        {
            var name = args.Length > 0 ? args[0].ToStringJS() : "";
            var now = (double)(Stopwatch.GetTimestamp() - StartTimestamp) / Stopwatch.Frequency * 1000.0;
            Marks[name] = now;

            var entry = realm.CreateObject();
            entry.Set(new JSString("name"), new JSString(name));
            entry.Set(new JSString("entryType"), new JSString("mark"));
            entry.Set(new JSString("startTime"), new JSNumber(now));
            entry.Set(new JSString("duration"), new JSNumber(0));
            Entries.Add(entry);
            return entry;
        }, 1);

        perf.DefineMethod("measure", (_, args) =>
        {
            var name = args.Length > 0 ? args[0].ToStringJS() : "";
            var startMark = args.Length > 1 ? args[1].ToStringJS() : null;
            var endMark = args.Length > 2 ? args[2].ToStringJS() : null;

            var startTime = startMark != null && Marks.TryGetValue(startMark, out var s) ? s : 0;
            var endTime = endMark != null && Marks.TryGetValue(endMark, out var e) ? e
                : (double)(Stopwatch.GetTimestamp() - StartTimestamp) / Stopwatch.Frequency * 1000.0;

            var entry = realm.CreateObject();
            entry.Set(new JSString("name"), new JSString(name));
            entry.Set(new JSString("entryType"), new JSString("measure"));
            entry.Set(new JSString("startTime"), new JSNumber(startTime));
            entry.Set(new JSString("duration"), new JSNumber(endTime - startTime));
            Entries.Add(entry);
            return entry;
        }, 1);

        perf.DefineMethod("getEntriesByName", (_, args) =>
        {
            var name = args.Length > 0 ? args[0].ToStringJS() : "";
            var result = realm.CreateArray();
            foreach (var entry in Entries)
                if (entry.Get(new JSString("name")).ToStringJS() == name)
                    result.Push(entry);
            return result;
        }, 1);

        perf.DefineMethod("clearMarks", (_, __) => { Marks.Clear(); return JSValue.Undefined; });
        perf.DefineMethod("clearMeasures", (_, __) => { Entries.Clear(); return JSValue.Undefined; });

        realm.GlobalObject.Set(new JSString("performance"), perf);
    }
}
