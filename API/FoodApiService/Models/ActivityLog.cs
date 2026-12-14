namespace FoodApiService.Models;

// One row per edit / cancel / delete (bills, orders, order items, cash) and per add / edit / delete of a
// master, written by ActivityLogInterceptor when the change is saved. Who, from which page, which record,
// and every changed field with its old and new value (Changes: JSON [{"f":"Field","o":"old","n":"new"}]).
public class ActivityLog : IBranchScoped
{
    public long Logid { get; set; }
    public DateTime Createdat { get; set; }
    public int? Userid { get; set; }
    public string? Username { get; set; }
    public string? Role { get; set; }
    // The screen the user was on (UI route, sent in the X-Page header).
    public string? Page { get; set; }
    // The API call, e.g. "POST /api/Items/UpdateItem".
    public string? Endpoint { get; set; }
    // Master / Bill / Order / Cash
    public string Area { get; set; } = "";
    // Item, Category, Bill, Order item, ...
    public string Module { get; set; } = "";
    // Added / Edited / Deleted / Cancelled / Reopened / ...
    public string Action { get; set; } = "";
    public string? Recordid { get; set; }
    public string? Recordname { get; set; }
    public string? Changes { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}
