using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace FoodApiService.Service;

// Writes the activity log (activity_log) for every save made by a signed-in user:
//   masters (items, categories, tables, tax, users, ...): every add, edit and delete;
//   bills: cancel, reopen, payment mode change, amount change on a reopened bill, delete;
//   orders: whole order cancelled / deleted; order items: cancelled, qty / price changed, added to an
//   existing order, deleted; cash: entries edited / deleted, opening or counted cash changed.
// Normal work (new orders, KOT status, settling a bill, table states) is not logged.
// The rows are saved in the same SaveChanges as the change itself. Saves without a signed-in user
// (start-up, background printing, sync uploads) are not logged.
public class ActivityLogInterceptor : SaveChangesInterceptor
{
    public const string PageHeader = "X-Page";
    // HttpContext.Items key: the reason the user typed for the change, added to the bill rows of the log.
    public const string ReasonKey = "ActivityReason";

    private const string CreateTableSql = @"
CREATE TABLE IF NOT EXISTS activity_log (
    logid      bigserial PRIMARY KEY,
    createdat  timestamp without time zone NOT NULL,
    userid     integer,
    username   varchar(100),
    role       varchar(50),
    page       varchar(200),
    endpoint   varchar(300),
    area       varchar(20) NOT NULL,
    module     varchar(50) NOT NULL,
    action     varchar(50) NOT NULL,
    recordid   varchar(50),
    recordname varchar(200),
    changes    text,
    branchid   integer,
    outletid   integer
);
CREATE INDEX IF NOT EXISTS ix_activity_log_branch ON activity_log (branchid, createdat DESC);";

    // Creates the table on an older database (same SQL as the Database/*.sql scripts).
    public static Task EnsureTableAsync(HotelContext context) => context.Database.ExecuteSqlRawAsync(CreateTableSql);

    private static readonly Dictionary<Type, (string Area, string Module)> Tracked = new()
    {
        [typeof(Item)] = ("Master", "Item"),
        [typeof(Category)] = ("Master", "Category"),
        [typeof(Choice)] = ("Master", "Choice"),
        [typeof(Itemchoice)] = ("Master", "Item choice"),
        [typeof(Kitchen)] = ("Master", "Kitchen"),
        [typeof(Mealtype)] = ("Master", "Meal type"),
        [typeof(Ordertype)] = ("Master", "Order type"),
        [typeof(Tax)] = ("Master", "Tax"),
        [typeof(Discount)] = ("Master", "Discount"),
        [typeof(Extracharge)] = ("Master", "Extra charge"),
        [typeof(Floor)] = ("Master", "Floor"),
        [typeof(Table)] = ("Master", "Table"),
        [typeof(Waiter)] = ("Master", "Waiter"),
        [typeof(User)] = ("Master", "User"),
        [typeof(Userrole)] = ("Master", "User role"),
        [typeof(Role)] = ("Master", "Role"),
        [typeof(Customer)] = ("Master", "Customer"),
        [typeof(CancelReason)] = ("Master", "Cancel reason"),
        [typeof(Branch)] = ("Master", "Branch"),
        [typeof(Outlet)] = ("Master", "Outlet"),
        [typeof(Timeslot)] = ("Master", "Time slot"),
        [typeof(Billheader)] = ("Bill", "Bill"),
        [typeof(Order)] = ("Order", "Order"),
        [typeof(Orderdetail)] = ("Order", "Order item"),
        [typeof(CashEntry)] = ("Cash", "Cash entry"),
        [typeof(CashDay)] = ("Cash", "Cash day"),
    };

    // Bookkeeping columns, never shown as a change.
    private static readonly HashSet<string> Skip = new(StringComparer.OrdinalIgnoreCase)
    {
        "Branchid", "Outletid", "Updatedby", "Updatedat", "Createdat", "Createdby",
        // Table: runtime state, changes all day with orders.
        "Tablestate", "Statesince", "Mergedinto"
    };

    // Never written to the log as values.
    private static readonly HashSet<string> Secret = new(StringComparer.OrdinalIgnoreCase) { "Password", "Managerpin" };

    // Property that names the record, first one found.
    private static readonly string[] NameProps =
    {
        "Billnumber", "Ordernumber", "Itemname", "Categoryname", "Choicename", "Kitchenname", "Mealtypename", "Ordertypename",
        "Taxname", "Discountname", "Extrachargename", "Floorname", "Tablename", "Waitername", "Username", "Rolename",
        "Reasonname", "Branchname", "Outletname", "Name", "Category", "Entrytype"
    };

    private readonly IHttpContextAccessor _http;
    // Logs of added records, whose id is only known after the save.
    private readonly ConcurrentDictionary<DbContext, List<(ActivityLog Log, EntityEntry Entry)>> _pending = new();

    public ActivityLogInterceptor(IHttpContextAccessor http)
    {
        _http = http;
    }

    private sealed record Change(string f, string? o, string? n);

    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        if (eventData.Context is HotelContext context)
            await CollectAsync(context, cancellationToken);
        return result;
    }

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        if (eventData.Context is HotelContext context)
            CollectAsync(context, CancellationToken.None).GetAwaiter().GetResult();
        return result;
    }

    public override async ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData eventData, int result, CancellationToken cancellationToken = default)
    {
        if (eventData.Context != null && _pending.TryRemove(eventData.Context, out var added))
        {
            foreach (var (log, entry) in added)
            {
                string? id = KeyOf(entry);
                if (id != null)
                    await eventData.Context.Database.ExecuteSqlInterpolatedAsync($"UPDATE activity_log SET recordid = {id} WHERE logid = {log.Logid}", cancellationToken);
            }
        }
        Detach(eventData.Context);
        return result;
    }

    public override int SavedChanges(SaveChangesCompletedEventData eventData, int result)
    {
        if (eventData.Context != null && _pending.TryRemove(eventData.Context, out var added))
        {
            foreach (var (log, entry) in added)
            {
                string? id = KeyOf(entry);
                if (id != null)
                    eventData.Context.Database.ExecuteSqlInterpolated($"UPDATE activity_log SET recordid = {id} WHERE logid = {log.Logid}");
            }
        }
        Detach(eventData.Context);
        return result;
    }

    public override void SaveChangesFailed(DbContextErrorEventData eventData)
    {
        if (eventData.Context != null)
            _pending.TryRemove(eventData.Context, out _);
    }

    public override Task SaveChangesFailedAsync(DbContextErrorEventData eventData, CancellationToken cancellationToken = default)
    {
        SaveChangesFailed(eventData);
        return Task.CompletedTask;
    }

    // Saved log rows are not tracked any further (a later save in the same request must not touch them).
    private static void Detach(DbContext? context)
    {
        if (context == null) return;
        foreach (var e in context.ChangeTracker.Entries<ActivityLog>().ToList())
            e.State = EntityState.Detached;
    }

    private async Task CollectAsync(HotelContext context, CancellationToken ct)
    {
        var http = _http.HttpContext;
        var user = http?.User;
        if (user?.Identity?.IsAuthenticated != true || !int.TryParse(user.FindFirst(TenantClaims.UserId)?.Value, out int userId))
            return;
        int? userBranch = int.TryParse(user.FindFirst(TenantClaims.BranchId)?.Value, out int b) ? b : null;
        int? userOutlet = int.TryParse(user.FindFirst(TenantClaims.OutletId)?.Value, out int o) ? o : null;

        context.ChangeTracker.DetectChanges();
        var entries = context.ChangeTracker.Entries()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted && Tracked.ContainsKey(e.Entity.GetType()))
            .ToList();
        if (entries.Count == 0)
            return;

        var now = DateTime.Now;
        string? page = http!.Request.Headers[PageHeader].FirstOrDefault();
        string endpoint = Cut($"{http.Request.Method} {http.Request.Path}", 300)!;
        string? username = user.FindFirst(ClaimTypes.Name)?.Value;
        string? role = user.FindFirst(ClaimTypes.Role)?.Value;
        var added = new List<(ActivityLog, EntityEntry)>();

        foreach (var entry in entries)
        {
            var (area, module) = Tracked[entry.Entity.GetType()];
            var found = await DescribeAsync(context, entry, area, ct);
            if (found == null)
                continue;
            var (action, changes) = found.Value;
            if (area == "Bill" && http.Items[ReasonKey] is string reason && !string.IsNullOrWhiteSpace(reason))
                changes.Add(new Change("Reason", null, Cut(reason, 250)));

            var scoped = entry.Entity as ITenantScoped;
            var log = new ActivityLog
            {
                Createdat = now,
                Userid = userId,
                Username = Cut(username, 100),
                Role = Cut(role, 50),
                Page = Cut(page, 200),
                Endpoint = endpoint,
                Area = area,
                Module = module,
                Action = action,
                Recordid = entry.State == EntityState.Added ? null : KeyOf(entry),
                Recordname = Cut(await NameOfAsync(context, entry, ct), 200),
                Changes = changes.Count == 0 ? null : JsonSerializer.Serialize(changes),
                Branchid = scoped?.Branchid ?? userBranch,
                Outletid = scoped?.Outletid ?? userOutlet
            };
            context.Add(log);
            if (entry.State == EntityState.Added)
                added.Add((log, entry));
        }
        if (added.Count > 0)
            _pending[context] = added;
    }

    // The action and field changes to log for this entry, or null when it is not logged.
    private static async Task<(string Action, List<Change> Changes)?> DescribeAsync(HotelContext context, EntityEntry entry, string area, CancellationToken ct)
    {
        if (entry.State == EntityState.Deleted)
            return ("Deleted", Snapshot(entry, entry.OriginalValues, old: true));

        if (entry.State == EntityState.Added)
        {
            if (area == "Master")
                return entry.Entity is Customer ? null : ("Added", Snapshot(entry, entry.CurrentValues, old: false));
            if (entry.Entity is Orderdetail line)
            {
                if (line.Cancelledat != null)
                    return ("Item cancelled", new List<Change> { new("Qty", null, line.Qty.ToString()), new("Reason", null, line.Cancelnote) });
                // A line added to an order that already existed (order edit); lines of a new order are not logged.
                bool newOrder = context.ChangeTracker.Entries<Order>().Any(o => o.State == EntityState.Added && (o.Entity.Orderid == line.Orderid || (o.Entity.Orderdetails?.Contains(line) ?? false)));
                return line.Orderid > 0 && !newOrder ? ("Item added", new List<Change> { new("Qty", null, line.Qty.ToString()) }) : null;
            }
            return null;
        }

        // Modified: old values from the tracked original, or from the database when the entity was attached
        // as a whole (master screens send the full record and mark it modified).
        PropertyValues? oldValues = entry.OriginalValues;
        bool attachedWhole = entry.Properties.All(p => p.IsModified || p.Metadata.IsPrimaryKey());
        if (attachedWhole)
            oldValues = await entry.GetDatabaseValuesAsync(ct);
        if (oldValues == null)
            return null;
        var diff = Diff(entry, oldValues);

        switch (entry.Entity)
        {
            case Billheader bill:
            {
                string? oldState = oldValues["Lifecyclestatus"] as string;
                if (bill.Lifecyclestatus != oldState && bill.Lifecyclestatus == BillLifecycle.Cancelled)
                    return ("Bill cancelled", Pick(diff, "Lifecyclestatus", "Cancelreason", "Totalamount"));
                if (bill.Lifecyclestatus != oldState && bill.Lifecyclestatus == BillLifecycle.Reopened)
                    return ("Bill reopened", Pick(diff, "Lifecyclestatus", "Reopenreason"));
                // A settled (or reopened) bill: payment mode or amount changed.
                bool wasClosed = BillLifecycle.IsSettled(oldState) || oldState == BillLifecycle.Reopened;
                string? oldMode = oldValues["Paymentmode"] as string;
                var keep = new List<Change>();
                if (wasClosed && !string.IsNullOrEmpty(oldMode))
                    keep.AddRange(Pick(diff, "Paymentmode", "Iscomplementary", "Complementaryreason"));
                // Settling a reopened bill again, or a settled bill's items edited in place.
                if (oldState == BillLifecycle.Reopened || (BillLifecycle.IsSettled(oldState) && BillLifecycle.IsSettled(bill.Lifecyclestatus)))
                    keep.AddRange(Pick(diff, "Totalamount", "Discount", "Customdiscount", "Subtotal", "Tax", "Extraamount"));
                if (keep.Count == 0)
                    return null;
                return (keep.Any(c => c.f is "Paymentmode" or "Iscomplementary") ? "Payment mode changed" : "Bill amount changed", keep);
            }
            case Order order:
            {
                string? oldStatus = oldValues["Status"] as string;
                if (order.Status == "cancelled" && oldStatus != "cancelled")
                    return ("Order cancelled", Pick(diff, "Status", "Remarks", "Totalprice"));
                return null;
            }
            case Orderdetail line:
            {
                if (line.Cancelledat != null && oldValues["Cancelledat"] == null)
                    return ("Item cancelled", new List<Change> { new("Qty", null, line.Qty.ToString()), new("Reason", null, line.Cancelnote) });
                var keep = new List<Change>();
                // A lowered qty is logged by its cancelled row; a raised qty and a price change are logged here.
                var qty = diff.FirstOrDefault(c => c.f == "Qty");
                if (qty != null && line.Qty > Convert.ToInt32(oldValues["Qty"] ?? 0))
                    keep.Add(qty);
                keep.AddRange(Pick(diff, "Price"));
                return keep.Count == 0 ? null : (keep.Any(c => c.f == "Price") ? "Price changed" : "Qty changed", keep);
            }
            case CashDay:
            {
                // First count of the day is normal work; changing a count already saved is logged.
                var keep = diff.Where(c => c.f is "Openingcash" or "Countedcash" && !string.IsNullOrEmpty(c.o)).ToList();
                return keep.Count == 0 ? null : ("Edited", keep);
            }
            default:
                return diff.Count == 0 ? null : ("Edited", diff);
        }
    }

    private static List<Change> Pick(List<Change> diff, params string[] fields) =>
        diff.Where(c => fields.Contains(c.f, StringComparer.OrdinalIgnoreCase)).ToList();

    private static List<Change> Diff(EntityEntry entry, PropertyValues oldValues)
    {
        var list = new List<Change>();
        foreach (var p in entry.Properties)
        {
            string name = p.Metadata.Name;
            if (p.Metadata.IsPrimaryKey() || Skip.Contains(name))
                continue;
            object? before = oldValues[name];
            object? after = p.CurrentValue;
            if (Equals(before, after))
                continue;
            if (Secret.Contains(name))
                list.Add(new Change(name, null, "(changed)"));
            else
                list.Add(new Change(name, Format(before), Format(after)));
        }
        return list;
    }

    // Every filled field of an added / deleted record.
    private static List<Change> Snapshot(EntityEntry entry, PropertyValues values, bool old)
    {
        var list = new List<Change>();
        foreach (var p in entry.Properties)
        {
            string name = p.Metadata.Name;
            if (p.Metadata.IsPrimaryKey() || Skip.Contains(name) || Secret.Contains(name))
                continue;
            string? v = Format(values[name]);
            if (string.IsNullOrEmpty(v))
                continue;
            list.Add(old ? new Change(name, v, null) : new Change(name, null, v));
        }
        return list;
    }

    private static string? Format(object? value) => value switch
    {
        null => null,
        string s => Cut(s, 500),
        decimal d => d.ToString("0.##", CultureInfo.InvariantCulture),
        double d => d.ToString("0.##", CultureInfo.InvariantCulture),
        DateTime t => t.ToString("dd-MM-yyyy HH:mm", CultureInfo.InvariantCulture),
        DateOnly d => d.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture),
        bool b => b ? "Yes" : "No",
        _ => Convert.ToString(value, CultureInfo.InvariantCulture)
    };

    private static string? KeyOf(EntityEntry entry)
    {
        var key = entry.Metadata.FindPrimaryKey();
        if (key == null) return null;
        var parts = key.Properties.Select(p => entry.Property(p.Name).CurrentValue?.ToString()).ToList();
        return parts.Any(p => p == null) ? null : string.Join("-", parts);
    }

    private static async Task<string?> NameOfAsync(HotelContext context, EntityEntry entry, CancellationToken ct)
    {
        if (entry.Entity is Orderdetail line)
        {
            string? item = await context.Items.AsNoTracking().Where(i => i.Itemid == line.Itemid).Select(i => i.Itemname).FirstOrDefaultAsync(ct);
            string? order = context.ChangeTracker.Entries<Order>().FirstOrDefault(o => o.Entity.Orderid == line.Orderid)?.Entity.Ordernumber
                            ?? await context.Orders.AsNoTracking().Where(o => o.Orderid == line.Orderid).Select(o => o.Ordernumber).FirstOrDefaultAsync(ct);
            return string.IsNullOrEmpty(order) ? item : $"{item} (order {order})";
        }
        var values = entry.State == EntityState.Deleted ? entry.OriginalValues : entry.CurrentValues;
        foreach (string name in NameProps)
        {
            var prop = entry.Metadata.FindProperty(name);
            if (prop != null && prop.ClrType == typeof(string) && values[prop] is string s && !string.IsNullOrWhiteSpace(s))
                return s;
        }
        return null;
    }

    private static string? Cut(string? value, int max) =>
        string.IsNullOrEmpty(value) || value.Length <= max ? value : value[..max];
}
