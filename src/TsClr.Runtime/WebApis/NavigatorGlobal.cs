using System.Globalization;
using System.Runtime.InteropServices;
using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class NavigatorGlobal
{
    public static void Install(Realm realm)
    {
        var nav = realm.CreateObject();

        nav.Set("userAgent", "TsClr/1.0");
        nav.Set("language", CultureInfo.CurrentCulture.Name);

        var langs = realm.CreateArray();
        langs.Push(new JSString(CultureInfo.CurrentCulture.Name));
        langs.Push(new JSString("en"));
        nav.Set("languages", langs);

        nav.Set("platform",
            OperatingSystem.IsWindows() ? "Win32" :
            OperatingSystem.IsMacOS() ? "MacIntel" : "Linux x86_64");

        nav.Set("hardwareConcurrency", System.Environment.ProcessorCount);
        nav.Set("onLine", JSValue.True);

        realm.GlobalObject.Set("navigator", nav);
    }
}
