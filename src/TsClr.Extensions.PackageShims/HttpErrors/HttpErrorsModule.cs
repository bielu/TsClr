using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Extensions.PackageShims.Statuses;

namespace TsClr.Extensions.PackageShims.HttpErrors;

/// <summary>
/// Built-in compatible implementation of 'http-errors' npm package.
///   var createError = require('http-errors');
///   throw createError(404, 'Not Found');
/// </summary>
[JSExport(Module = "http-errors")]
public static class HttpErrorsModule
{
    [JSExport("default")]
    public static JSValue CreateError(JSValue[] args)
    {
        int status = 500;
        string message = "";

        if (args.Length > 0 && args[0].IsNumber)
        {
            status = (int)args[0].AsNumber();
            message = args.Length > 1 ? args[1].ToStringJS() : StatusesModule.CodeToMessage.GetValueOrDefault(status, "Error");
        }
        else if (args.Length > 0 && args[0].IsString)
        {
            message = args[0].AsString();
        }

        var err = Realm.Current.CreateObject();
        err.Set("message", message);
        err.Set("status", (double)status);
        err.Set("statusCode", (double)status);
        err.Set("name", status >= 500 ? "ServerError" : "ClientError");
        err.Set("expose", status < 500);
        return err;
    }

    // HttpError check
    [JSExport("isHttpError")]
    public static bool IsHttpError(JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsObject) return false;
        var obj = args[0].AsObject();
        return !obj.Get("status").IsNullOrUndefined || !obj.Get("statusCode").IsNullOrUndefined;
    }
}
