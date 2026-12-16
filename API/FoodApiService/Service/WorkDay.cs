using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Service;

// Business day of a branch.
// appsettings "MakeworkPeriodOpen": true  -> the open work period's date is used for orders and bills until
//                                           it is closed, however many days it stays open; the next one
//                                           opened takes the date it was opened.
//                                   false -> as before: today's date, and only a work period of today counts.
public static class WorkDay
{
    /// <summary>Set at startup from appsettings "MakeworkPeriodOpen".</summary>
    public static bool KeepOpen { get; set; }

    public static async Task<DateTime> BusinessDateAsync(this HotelContext context, int? branchId)
    {
        if (!KeepOpen)
            return DateHelper.GetBusinessDate(DateTime.Now);
        var open = await context.Workperiods.AsNoTracking()
            .Where(w => w.Branchid == branchId && w.Status == "open")
            .OrderByDescending(w => w.Id)
            .Select(w => (DateOnly?)w.Date)
            .FirstOrDefaultAsync();
        return open?.ToDateTime(TimeOnly.MinValue) ?? DateHelper.GetBusinessDate(DateTime.Now);
    }

    public static async Task<DateOnly> BusinessDayAsync(this HotelContext context, int? branchId)
        => DateOnly.FromDateTime(await context.BusinessDateAsync(branchId));

    // Can orders be taken: an open work period of today (or, with MakeworkPeriodOpen, any open one).
    public static Task<bool> HasOpenWorkPeriodAsync(this HotelContext context, int? branchId)
    {
        if (KeepOpen)
            return context.Workperiods.AnyAsync(w => w.Branchid == branchId && w.Status == "open");
        var today = DateOnly.FromDateTime(DateHelper.GetBusinessDate(DateTime.Now));
        return context.Workperiods.AnyAsync(w => w.Date == today && w.Branchid == branchId && w.Status == "open");
    }
}
