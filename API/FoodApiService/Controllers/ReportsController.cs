using FoodApiService.Models;
using FoodApiService.Service;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Controllers;

// appsettings "ReportSettings": tunables of the reports below (no database change).
public class ReportSettings
{
    // Captain rewards: this % of each captain's item sales.
    public decimal CaptainRewardPercent { get; set; } = 1m;

    // Parcel waiting time: orders that took longer than this are counted as late.
    public int ParcelTargetMinutes { get; set; } = 20;
}

// Read-only reports built from data the app already stores (bills, orders, parties, seats, table history,
// the dine-in audit log). Nothing here writes to the database.
//
// Dates are business dates (from / to inclusive), like the other reports; the change log uses the time
// of the change. Sales figures use the same bills as the Sales Report (every bill except cancelled ones).
// Table / seat / item figures use the item value of the orders (before tax, discount and extra charges).
[Route("api/[controller]")]
[Authorize(Roles = "Manager,Admin,SuperAdmin")]
public class ReportsController : ControllerBase
{
    private const int DineIn = 1, Takeaway = 2, HomeDelivery = 3;

    private readonly HotelContext _context;
    private readonly ITenantContext _tenant;
    private readonly ReportSettings _settings;

    public ReportsController(HotelContext context, ITenantContext tenant, IConfiguration configuration)
    {
        _context = context;
        _tenant = tenant;
        _settings = configuration.GetSection("ReportSettings").Get<ReportSettings>() ?? new ReportSettings();
    }

    private static (DateTime from, DateTime to) Days(DateTime? fromDate, DateTime? toDate)
    {
        var from = (fromDate ?? DateTime.Today).Date;
        var to = (toDate ?? from).Date;
        return to < from ? (to, from) : (from, to);
    }

    private IQueryable<Billheader> BillsIn(TenantInfo tenant, DateTime from, DateTime to, int? branchId) =>
        _context.Billheaders.AsNoTracking().ForBranch(tenant, branchId)
            .Where(b => b.Businessdate >= from && b.Businessdate <= to);

    private Task<Dictionary<int, string>> UserNamesAsync(IEnumerable<int?> ids)
    {
        var list = ids.Where(i => i.HasValue).Select(i => i!.Value).Distinct().ToList();
        return _context.Users.AsNoTracking().Where(u => list.Contains(u.Userid)).ToDictionaryAsync(u => u.Userid, u => u.Username);
    }

    private Task<Dictionary<int, string>> BranchNamesAsync(TenantInfo tenant)
    {
        var ids = tenant.BranchesFor(null).ToList();
        return _context.Branches.AsNoTracking().Where(b => ids.Contains(b.Branchid))
            .ToDictionaryAsync(b => b.Branchid, b => b.Branchname ?? $"Branch {b.Branchid}");
    }

    private Task<Dictionary<int, string>> OrderTypeNamesAsync() =>
        _context.Ordertypes.AsNoTracking().ToDictionaryAsync(t => t.Ordertypeid, t => t.Ordertypename ?? $"Type {t.Ordertypeid}");

    // Order type of each bill (from its first order).
    private async Task<Dictionary<int, int?>> BillOrderTypesAsync(List<int> billIds) =>
        (await _context.Billdetails.AsNoTracking().Where(d => billIds.Contains(d.Billid))
            .Select(d => new { d.Billid, d.Order.Ordertypeid }).ToListAsync())
        .GroupBy(x => x.Billid).ToDictionary(g => g.Key, g => g.Select(x => x.Ordertypeid).FirstOrDefault());

    private static decimal Pct(decimal part, decimal whole) => whole == 0 ? 0 : Math.Round(part * 100m / whole, 1);
    private static decimal? Growth(decimal now, decimal before) => before == 0 ? (now == 0 ? 0 : null) : Math.Round((now - before) * 100m / before, 1);

    // ================================================================ cancelled bills

    [HttpGet("CancelledBills")]
    // Filters: order type and captain (the party's captain, else the order's waiter).
    // Also returns the captains for the dropdown and the total of each order type.
    public async Task<IActionResult> CancelledBills(DateTime? fromDate, DateTime? toDate, int? branchId = null,
        int? orderTypeId = null, int? captainId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (dayFrom, dayTo) = Days(fromDate, toDate);
        var bills = await BillsIn(tenant, dayFrom, dayTo, branchId)
            .Where(b => b.Lifecyclestatus == BillLifecycle.Cancelled)
            .OrderByDescending(b => b.Cancelledat ?? b.Datetime)
            .ToListAsync();
        var billIds = bills.Select(b => b.Billid).ToList();
        var orders = (await _context.Billdetails.AsNoTracking().Where(d => billIds.Contains(d.Billid))
                .Select(d => new
                {
                    d.Billid,
                    d.Orderid,
                    d.Order.Ordertypeid,
                    CaptainId = d.Order.Partyid != null
                        ? _context.Parties.Where(p => p.Partyid == d.Order.Partyid).Select(p => p.Captainid).FirstOrDefault() ?? d.Order.Waiterid
                        : d.Order.Waiterid
                }).ToListAsync())
            .GroupBy(o => o.Billid)
            .ToDictionary(g => g.Key, g => new
            {
                OrderIds = g.Select(o => o.Orderid).Distinct().OrderBy(o => o).ToList(),
                Type = g.OrderBy(o => o.Orderid).Select(o => o.Ordertypeid).FirstOrDefault(),
                Captain = g.OrderBy(o => o.Orderid).Select(o => (int?)o.CaptainId).FirstOrDefault(c => c > 0)
            });
        var users = await UserNamesAsync(bills.Select(b => b.Cancelledby).Concat(bills.Select(b => b.CreatedBy))
            .Concat(orders.Values.Select(o => o.Captain)));
        var branches = await BranchNamesAsync(tenant);
        var types = await OrderTypeNamesAsync();

        // Captain dropdown: every captain on the period's cancelled bills, before the filters.
        var captains = orders.Values.Where(o => o.Captain != null).Select(o => o.Captain!.Value).Distinct()
            .Select(id => new { id, name = users.GetValueOrDefault(id) ?? $"User {id}" }).OrderBy(c => c.name).ToList();

        var data = bills.Select(b =>
        {
            var o = orders.GetValueOrDefault(b.Billid);
            return new
            {
                b.Billid,
                b.Billnumber,
                orderids = o == null ? "" : string.Join(", ", o.OrderIds),
                b.Datetime,
                b.Businessdate,
                branch = b.Branchid is int br ? branches.GetValueOrDefault(br) : null,
                ordertypeid = o?.Type,
                ordertype = o?.Type is int t ? types.GetValueOrDefault(t) : null,
                billtype = b.Iscomplementary == true ? "Non Chargeable Bill" : "Chargeable Bill",
                orderprice = b.Subtotal ?? 0m,
                captainid = o?.Captain,
                captain = o?.Captain is int cp ? users.GetValueOrDefault(cp) : null,
                amount = b.Totalamount ?? 0m,
                b.Paymentmode,
                billedby = b.CreatedBy is int c ? users.GetValueOrDefault(c) : null,
                reason = b.Cancelreason,
                cancelledby = b.Cancelledby is int u ? users.GetValueOrDefault(u) : null,
                b.Cancelledat
            };
        })
        .Where(x => orderTypeId is not > 0 || x.ordertypeid == orderTypeId)
        .Where(x => captainId is not > 0 || x.captainid == captainId)
        .ToList();

        var byType = data.GroupBy(x => x.ordertypeid)
            .Select(g => new { name = g.Key is int t ? types.GetValueOrDefault(t) ?? $"Type {t}" : "Other", count = g.Count(), amount = g.Sum(x => x.amount) })
            .OrderBy(x => x.name).ToList();
        return Ok(new { status = "Success", data, captains, byType, summary = new { count = data.Count, amount = data.Sum(x => x.amount) } });
    }

    // ================================================================ discount bills

    [HttpGet("DiscountBills")]
    public async Task<IActionResult> DiscountBills(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var bills = await BillsIn(tenant, from, to, branchId).NotCancelled()
            .Where(b => b.Discount > 0)
            .OrderByDescending(b => b.Datetime)
            .ToListAsync();
        var discountIds = bills.Where(b => b.Discountid != null).Select(b => b.Discountid!.Value).Distinct().ToList();
        var names = await _context.Discounts.AsNoTracking().Where(d => discountIds.Contains(d.Discountid))
            .ToDictionaryAsync(d => d.Discountid, d => d.Discountname ?? $"Discount {d.Discountid}");
        var users = await UserNamesAsync(bills.Select(b => b.CreatedBy));
        var branches = await BranchNamesAsync(tenant);
        var types = await OrderTypeNamesAsync();
        var billTypes = await BillOrderTypesAsync(bills.Select(b => b.Billid).ToList());

        var data = bills.Select(b =>
        {
            decimal subtotal = b.Subtotal ?? 0m, discount = b.Discount ?? 0m;
            return new
            {
                b.Billid,
                b.Billnumber,
                b.Datetime,
                branch = b.Branchid is int br ? branches.GetValueOrDefault(br) : null,
                ordertype = billTypes.GetValueOrDefault(b.Billid) is int t ? types.GetValueOrDefault(t) : null,
                discountname = b.Discountid is int d ? names.GetValueOrDefault(d) ?? "Discount" : "Custom",
                subtotal,
                discount,
                percent = Pct(discount, subtotal),
                total = b.Totalamount ?? 0m,
                b.Paymentmode,
                billedby = b.CreatedBy is int c ? users.GetValueOrDefault(c) : null
            };
        }).ToList();
        var byName = data.GroupBy(x => x.discountname)
            .Select(g => new { name = g.Key, bills = g.Count(), discount = g.Sum(x => x.discount) })
            .OrderByDescending(x => x.discount).ToList();
        return Ok(new
        {
            status = "Success",
            data,
            summary = new { count = data.Count, discount = data.Sum(x => x.discount), subtotal = data.Sum(x => x.subtotal), byName }
        });
    }

    // ================================================================ table / seat sales

    [HttpGet("TableSales")]
    public async Task<IActionResult> TableSales(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var orders = await BillsIn(tenant, from, to, branchId).NotCancelled()
            .SelectMany(b => b.Billdetails)
            .Where(d => d.Order.Ordertypeid == DineIn && d.Order.Tableid != null)
            .Select(d => new { d.Billid, d.Order.Orderid, Tableid = d.Order.Tableid!.Value, d.Order.Partyid, Amount = d.Order.Totalprice ?? 0m })
            .Distinct()
            .ToListAsync();
        var tableIds = orders.Select(o => o.Tableid).Distinct().ToList();
        var tables = await _context.Tables.AsNoTracking().Where(t => tableIds.Contains(t.Tableid))
            .Select(t => new { t.Tableid, t.Tablename, t.Floorid, t.Capacity }).ToDictionaryAsync(t => t.Tableid);
        var floors = await _context.Floors.AsNoTracking().ToDictionaryAsync(f => f.Floorid, f => f.Floorname);
        var partyIds = orders.Where(o => o.Partyid != null).Select(o => o.Partyid!.Value).Distinct().ToList();
        var people = await _context.Parties.AsNoTracking().Where(p => partyIds.Contains(p.Partyid)).ToDictionaryAsync(p => p.Partyid, p => p.People);

        var byTable = orders.GroupBy(o => o.Tableid).Select(g =>
        {
            var t = tables.GetValueOrDefault(g.Key);
            var parties = g.Where(o => o.Partyid != null).Select(o => o.Partyid!.Value).Distinct().ToList();
            int bills = g.Select(o => o.Billid).Distinct().Count();
            decimal amount = g.GroupBy(o => o.Orderid).Sum(o => o.First().Amount);
            return new
            {
                tableid = g.Key,
                table = t?.Tablename ?? $"Table {g.Key}",
                floor = t != null ? floors.GetValueOrDefault(t.Floorid) : null,
                seats = t?.Capacity ?? 0,
                orders = g.Select(o => o.Orderid).Distinct().Count(),
                bills,
                parties = parties.Count,
                guests = parties.Sum(p => people.GetValueOrDefault(p)),
                amount,
                perbill = bills == 0 ? 0 : Math.Round(amount / bills, 2)
            };
        }).OrderByDescending(x => x.amount).ToList();

        // Seat-wise (seat flow): items tagged to a seat; party items with no seat are "All (shared)".
        var orderIds = orders.Select(o => o.Orderid).Distinct().ToList();
        var lines = await _context.Orderdetails.AsNoTracking().Where(d => orderIds.Contains(d.Orderid))
            .Select(d => new { d.Orderid, d.Seatid, d.Qty, Amount = d.Sumofprice ?? d.Qty * d.Price }).ToListAsync();
        var partyOrders = orders.Where(o => o.Partyid != null).Select(o => o.Orderid).ToHashSet();
        var seatIds = lines.Where(l => l.Seatid != null).Select(l => l.Seatid!.Value).Distinct().ToList();
        var seatNames = await _context.Seats.AsNoTracking().Where(s => seatIds.Contains(s.Seatid))
            .Select(s => new { s.Seatid, s.Seatname, s.Tableid }).ToDictionaryAsync(s => s.Seatid);
        var bySeat = lines.Where(l => partyOrders.Contains(l.Orderid))
            .GroupBy(l => l.Seatid)
            .Select(g =>
            {
                var s = g.Key is int id ? seatNames.GetValueOrDefault(id) : null;
                return new
                {
                    seat = g.Key == null ? "All (shared)" : s?.Seatname ?? $"Seat {g.Key}",
                    table = s != null && tables.TryGetValue(s.Tableid, out var t) ? t.Tablename : null,
                    qty = g.Sum(x => x.Qty),
                    amount = g.Sum(x => x.Amount)
                };
            })
            .OrderByDescending(x => x.amount).ToList();

        return Ok(new
        {
            status = "Success",
            data = byTable,
            seats = bySeat,
            summary = new
            {
                tables = byTable.Count,
                bills = byTable.Sum(x => x.bills),
                parties = byTable.Sum(x => x.parties),
                guests = byTable.Sum(x => x.guests),
                amount = byTable.Sum(x => x.amount)
            }
        });
    }

    // ================================================================ table occupancy / turnover

    // A sitting = a party at the table (seat flow: first seat taken -> last seat left), or a bill of
    // orders taken before parties (first order -> bill). Seats held for a token that never sat are left out.
    [HttpGet("TableOccupancy")]
    public async Task<IActionResult> TableOccupancy(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var now = DateTime.Now;
        var fromDay = DateOnly.FromDateTime(from);
        var toDay = DateOnly.FromDateTime(to);

        var tables = await _context.Tables.AsNoTracking().ForBranch(tenant, branchId).Where(t => t.Status == true)
            .Select(t => new { t.Tableid, t.Tablename, t.Floorid, t.Capacity, t.Tablestate }).ToListAsync();
        var tableIds = tables.Select(t => t.Tableid).ToList();
        var floors = await _context.Floors.AsNoTracking().ToDictionaryAsync(f => f.Floorid, f => f.Floorname);

        var seatLinks = await _context.PartySeats.AsNoTracking()
            .Join(_context.Seats.Where(s => tableIds.Contains(s.Tableid)), ps => ps.Seatid, s => s.Seatid, (ps, s) => new { ps.Partyid, s.Tableid, ps.Fromtime, ps.Totime })
            .Join(_context.Parties.Where(p => p.Bizdate >= fromDay && p.Bizdate <= toDay
                                            && p.Status != PartyStatus.Held
                                            && !(p.Tokenid != null && p.Captainid == null)),
                x => x.Partyid, p => p.Partyid, (x, p) => new { x.Partyid, x.Tableid, x.Fromtime, x.Totime, p.People })
            .ToListAsync();
        var partySittings = seatLinks.GroupBy(x => (x.Partyid, x.Tableid)).Select(g => new
        {
            g.Key.Tableid,
            Seats = g.Count(),
            Minutes = Math.Max(0, (g.Max(x => x.Totime ?? now) - g.Min(x => x.Fromtime)).TotalMinutes),
            Start = g.Min(x => x.Fromtime)
        }).ToList();

        // Orders taken before parties: first order -> bill time, per bill and table.
        var nullableIds = tableIds.Select(i => (int?)i).ToList();
        var legacy = await BillsIn(tenant, from, to, branchId).NotCancelled()
            .SelectMany(b => b.Billdetails, (b, d) => new { b.Billid, b.Datetime, d.Order })
            .Where(x => x.Order.Partyid == null && x.Order.Ordertypeid == DineIn && nullableIds.Contains(x.Order.Tableid))
            .Select(x => new { x.Billid, x.Datetime, Tableid = x.Order.Tableid!.Value, x.Order.Timedate })
            .ToListAsync();
        var legacySittings = legacy.GroupBy(x => (x.Billid, x.Tableid)).Select(g => new
        {
            g.Key.Tableid,
            Seats = 0,
            Minutes = Math.Max(0, (g.First().Datetime - g.Min(x => x.Timedate)).TotalMinutes),
            Start = g.Min(x => x.Timedate)
        }).ToList();

        // Seats free right now per table: active seats minus the ones a party is sitting on.
        var activeSeats = await _context.Seats.AsNoTracking().Where(s => tableIds.Contains(s.Tableid) && s.Active)
            .Select(s => new { s.Seatid, s.Tableid }).ToListAsync();
        var activeSeatIds = activeSeats.Select(s => s.Seatid).ToList();
        var takenSeatIds = (await _context.PartySeats.AsNoTracking().Where(p => activeSeatIds.Contains(p.Seatid) && p.Totime == null)
            .Select(p => p.Seatid).ToListAsync()).ToHashSet();
        var freeSeats = activeSeats.Where(s => !takenSeatIds.Contains(s.Seatid))
            .GroupBy(s => s.Tableid).ToDictionary(g => g.Key, g => g.Count());

        var all = partySittings.Concat(legacySittings).ToList();
        var data = tables.Select(t =>
        {
            var mine = all.Where(s => s.Tableid == t.Tableid).ToList();
            return new
            {
                t.Tableid,
                table = t.Tablename,
                floor = floors.GetValueOrDefault(t.Floorid),
                seats = t.Capacity,
                sittings = mine.Count,
                guests = mine.Sum(s => s.Seats),
                occupiedminutes = (int)Math.Round(mine.Sum(s => s.Minutes)),
                avgminutes = mine.Count == 0 ? 0 : (int)Math.Round(mine.Average(s => s.Minutes)),
                longestminutes = mine.Count == 0 ? 0 : (int)Math.Round(mine.Max(s => s.Minutes)),
                state = t.Tablestate,
                freeseats = freeSeats.GetValueOrDefault(t.Tableid)
            };
        }).OrderByDescending(x => x.sittings).ThenBy(x => x.table).ToList();

        var byHour = Enumerable.Range(0, 24).Select(h => new { hour = h, sittings = all.Count(s => s.Start.Hour == h) })
            .Where(x => x.sittings > 0).ToList();
        return Ok(new
        {
            status = "Success",
            data,
            byHour,
            summary = new
            {
                tables = tables.Count,
                occupiedNow = tables.Count(t => t.Tablestate == TableStates.Occupied),
                sittings = all.Count,
                avgminutes = all.Count == 0 ? 0 : (int)Math.Round(all.Average(s => s.Minutes)),
                turnover = tables.Count == 0 ? 0 : Math.Round((decimal)all.Count / tables.Count, 1)
            }
        });
    }

    // ================================================================ statistics / charts / analysis

    private sealed record ItemLine(int Itemid, string Item, string Category, int Qty, decimal Amount);

    private sealed class Stats
    {
        public int Bills;
        public decimal Gross, Discount, Extra, Tax, Net;
        public int ComplimentaryBills;
        public decimal ComplimentaryAmount;
        public int CancelledBills;
        public decimal CancelledAmount;
        public int ItemsQty;
        public int Guests;
        public List<(int? Type, decimal Amount, DateTime At, string? Mode, DateTime Day)> BillRows = new();
        public List<ItemLine> Lines = new();
    }

    private async Task<Stats> StatsAsync(TenantInfo tenant, DateTime from, DateTime to, int? branchId)
    {
        var all = await BillsIn(tenant, from, to, branchId).ToListAsync();
        var bills = all.Where(b => b.Lifecyclestatus != BillLifecycle.Cancelled).ToList();
        var cancelled = all.Where(b => b.Lifecyclestatus == BillLifecycle.Cancelled).ToList();
        var billIds = bills.Select(b => b.Billid).ToList();
        var types = await BillOrderTypesAsync(billIds);

        var orders = await _context.Billdetails.AsNoTracking().Where(d => billIds.Contains(d.Billid))
            .Select(d => new { d.Orderid, d.Order.Partyid }).Distinct().ToListAsync();
        var orderIds = orders.Select(o => o.Orderid).Distinct().ToList();
        var partyIds = orders.Where(o => o.Partyid != null).Select(o => o.Partyid!.Value).Distinct().ToList();
        int guests = partyIds.Count == 0 ? 0 : await _context.Parties.AsNoTracking().Where(p => partyIds.Contains(p.Partyid)).SumAsync(p => p.People);

        var lines = await _context.Orderdetails.AsNoTracking().Where(d => orderIds.Contains(d.Orderid))
            .Join(_context.Items, d => d.Itemid, i => i.Itemid, (d, i) => new { d.Itemid, i.Itemname, i.Categoryid, d.Qty, Amount = d.Sumofprice ?? d.Qty * d.Price })
            .ToListAsync();
        var catIds = lines.Select(l => l.Categoryid).Distinct().ToList();
        var cats = await _context.Categories.AsNoTracking().Where(c => catIds.Contains(c.Categoryid)).ToDictionaryAsync(c => c.Categoryid, c => c.Categoryname ?? "");

        return new Stats
        {
            Bills = bills.Count,
            Gross = bills.Sum(b => b.Subtotal ?? 0m),
            Discount = bills.Sum(b => b.Discount ?? 0m),
            Extra = bills.Sum(b => b.Extraamount ?? 0m),
            Tax = bills.Sum(b => b.Tax ?? 0m),
            Net = bills.Sum(b => b.Totalamount ?? 0m),
            ComplimentaryBills = bills.Count(b => b.Lifecyclestatus == BillLifecycle.Complementary || b.Iscomplementary == true),
            ComplimentaryAmount = bills.Where(b => b.Lifecyclestatus == BillLifecycle.Complementary || b.Iscomplementary == true).Sum(b => b.Subtotal ?? 0m),
            CancelledBills = cancelled.Count,
            CancelledAmount = cancelled.Sum(b => b.Totalamount ?? 0m),
            ItemsQty = lines.Sum(l => l.Qty),
            Guests = guests,
            BillRows = bills.Select(b => (types.GetValueOrDefault(b.Billid), b.Totalamount ?? 0m, b.Datetime, b.Paymentmode, (b.Businessdate ?? b.Datetime).Date)).ToList(),
            Lines = lines.Select(l => new ItemLine(l.Itemid, l.Itemname ?? $"Item {l.Itemid}", cats.GetValueOrDefault(l.Categoryid) ?? "", l.Qty, l.Amount)).ToList()
        };
    }

    // Totals, averages and break-ups (order type, payment mode, hour, day, weekday, category, top items).
    // Also feeds the Sales Chart page.
    [HttpGet("Statistics")]
    public async Task<IActionResult> Statistics(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var s = await StatsAsync(tenant, from, to, branchId);
        var types = await OrderTypeNamesAsync();

        var days = Enumerable.Range(0, (to - from).Days + 1).Select(i => from.AddDays(i))
            .Select(d => new { date = d, bills = s.BillRows.Count(b => b.Day == d), amount = s.BillRows.Where(b => b.Day == d).Sum(b => b.Amount) })
            .ToList();
        return Ok(new
        {
            status = "Success",
            summary = new
            {
                bills = s.Bills,
                gross = s.Gross,
                discount = s.Discount,
                extra = s.Extra,
                tax = s.Tax,
                net = s.Net,
                avgbill = s.Bills == 0 ? 0 : Math.Round(s.Net / s.Bills, 2),
                itemsqty = s.ItemsQty,
                guests = s.Guests,
                perguest = s.Guests == 0 ? 0 : Math.Round(s.Net / s.Guests, 2),
                complimentarybills = s.ComplimentaryBills,
                complimentaryamount = s.ComplimentaryAmount,
                cancelledbills = s.CancelledBills,
                cancelledamount = s.CancelledAmount,
                days = days.Count,
                perday = days.Count == 0 ? 0 : Math.Round(s.Net / days.Count, 2)
            },
            byOrderType = s.BillRows.GroupBy(b => b.Type)
                .Select(g => new { name = g.Key is int t ? types.GetValueOrDefault(t) ?? $"Type {t}" : "Other", bills = g.Count(), amount = g.Sum(b => b.Amount), share = Pct(g.Sum(b => b.Amount), s.Net) })
                .OrderByDescending(x => x.amount).ToList(),
            byPayment = s.BillRows.GroupBy(b => string.IsNullOrWhiteSpace(b.Mode) ? "Not set" : b.Mode!)
                .Select(g => new { name = g.Key, bills = g.Count(), amount = g.Sum(b => b.Amount), share = Pct(g.Sum(b => b.Amount), s.Net) })
                .OrderByDescending(x => x.amount).ToList(),
            byHour = Enumerable.Range(0, 24)
                .Select(h => new { hour = h, bills = s.BillRows.Count(b => b.At.Hour == h), amount = s.BillRows.Where(b => b.At.Hour == h).Sum(b => b.Amount) })
                .ToList(),
            byDay = days,
            byWeekday = Enumerable.Range(0, 7).Select(i => (DayOfWeek)((i + 1) % 7))
                .Select(d => new { day = d.ToString()[..3], bills = s.BillRows.Count(b => b.Day.DayOfWeek == d), amount = s.BillRows.Where(b => b.Day.DayOfWeek == d).Sum(b => b.Amount) })
                .ToList(),
            byCategory = s.Lines.GroupBy(l => l.Category)
                .Select(g => new { name = string.IsNullOrEmpty(g.Key) ? "Other" : g.Key, qty = g.Sum(l => l.Qty), amount = g.Sum(l => l.Amount) })
                .OrderByDescending(x => x.amount).ToList(),
            topItems = s.Lines.GroupBy(l => (l.Itemid, l.Item))
                .Select(g => new { name = g.Key.Item, qty = g.Sum(l => l.Qty), amount = g.Sum(l => l.Amount) })
                .OrderByDescending(x => x.amount).Take(15).ToList()
        });
    }

    // This period against the previous period of the same length: totals, order types, categories,
    // items and hours, with the change in %.
    [HttpGet("Analysis")]
    public async Task<IActionResult> Analysis(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        int length = (to - from).Days + 1;
        var prevTo = from.AddDays(-1);
        var prevFrom = prevTo.AddDays(-(length - 1));
        var now = await StatsAsync(tenant, from, to, branchId);
        var before = await StatsAsync(tenant, prevFrom, prevTo, branchId);
        var types = await OrderTypeNamesAsync();

        object Compare<TKey>(Func<Stats, IEnumerable<(TKey key, decimal amount, int count)>> pick, Func<TKey, string> label, int take = 50) where TKey : notnull
        {
            var a = pick(now).GroupBy(x => x.key).ToDictionary(g => g.Key, g => (amount: g.Sum(x => x.amount), count: g.Sum(x => x.count)));
            var b = pick(before).GroupBy(x => x.key).ToDictionary(g => g.Key, g => (amount: g.Sum(x => x.amount), count: g.Sum(x => x.count)));
            return a.Keys.Union(b.Keys)
                .Select(k =>
                {
                    var cur = a.GetValueOrDefault(k);
                    var old = b.GetValueOrDefault(k);
                    return new { name = label(k), amount = cur.amount, count = cur.count, previous = old.amount, previouscount = old.count, change = Growth(cur.amount, old.amount) };
                })
                .OrderByDescending(x => x.amount).ThenByDescending(x => x.previous).Take(take).ToList();
        }

        object Totals(Stats s) => new
        {
            bills = s.Bills,
            net = s.Net,
            avgbill = s.Bills == 0 ? 0 : Math.Round(s.Net / s.Bills, 2),
            guests = s.Guests,
            itemsqty = s.ItemsQty,
            discount = s.Discount
        };

        return Ok(new
        {
            status = "Success",
            period = new { from, to, prevFrom, prevTo, days = length },
            current = Totals(now),
            previous = Totals(before),
            change = new
            {
                bills = Growth(now.Bills, before.Bills),
                net = Growth(now.Net, before.Net),
                avgbill = Growth(now.Bills == 0 ? 0 : now.Net / now.Bills, before.Bills == 0 ? 0 : before.Net / before.Bills),
                guests = Growth(now.Guests, before.Guests),
                itemsqty = Growth(now.ItemsQty, before.ItemsQty)
            },
            byOrderType = Compare(s => s.BillRows.Select(r => (key: r.Type ?? 0, amount: r.Amount, count: 1)), k => k == 0 ? "Other" : types.GetValueOrDefault(k) ?? $"Type {k}"),
            byCategory = Compare(s => s.Lines.Select(l => (key: string.IsNullOrEmpty(l.Category) ? "Other" : l.Category, amount: l.Amount, count: l.Qty)), k => k),
            byItem = Compare(s => s.Lines.Select(l => (key: l.Item, amount: l.Amount, count: l.Qty)), k => k, 25),
            byHour = Compare(s => s.BillRows.Select(r => (key: r.At.Hour, amount: r.Amount, count: 1)), k => $"{k:00}:00", 24)
        });
    }

    // ================================================================ bill / KOT change log

    private static readonly Dictionary<string, string> AuditLabels = new()
    {
        [DineinEvents.ItemCancelled] = "Item cancelled",
        [DineinEvents.PaymentModeChanged] = "Payment mode changed",
        [DineinEvents.ComplimentaryApproved] = "Complimentary approved",
        [DineinEvents.BillDiscountApproved] = "Bill discount approved",
        [DineinEvents.SeatMoved] = "Seat moved",
        [DineinEvents.SeatTransferred] = "Seat transferred",
        [DineinEvents.SeatReleased] = "Seat released",
        [DineinEvents.SeatAdded] = "Seat added",
        [DineinEvents.Split] = "Bill split",
        [DineinEvents.QuotationCreated] = "Bills clubbed",
        [DineinEvents.QuotationChanged] = "Club bill changed",
        [DineinEvents.QuotationVoided] = "Club bill voided",
        [DineinEvents.FinalBill] = "Final bill",
        [DineinEvents.PartyUpdated] = "Party changed",
        [DineinEvents.PartyClosed] = "Party closed"
    };

    // Bills reopened / cancelled and the dine-in changes (item cancels, payment mode changes, seat moves,
    // transfers, splits, clubbing) between the dates, newest first.
    [HttpGet("BillChanges")]
    public async Task<IActionResult> BillChanges(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var end = to.AddDays(1);
        var bills = _context.Billheaders.AsNoTracking().ForBranch(tenant, branchId);

        var reopened = await bills.Where(b => b.Reopenedat >= from && b.Reopenedat < end)
            .Select(b => new { b.Billid, b.Billnumber, b.Reopenedat, b.Reopenreason, b.Reopenedby, b.Totalamount, b.Branchid }).ToListAsync();
        var cancelled = await bills.Where(b => b.Cancelledat >= from && b.Cancelledat < end)
            .Select(b => new { b.Billid, b.Billnumber, b.Cancelledat, b.Cancelreason, b.Cancelledby, b.Totalamount, b.Branchid }).ToListAsync();
        var keys = AuditLabels.Keys.ToList();
        var audits = await _context.DineinAudits.AsNoTracking().ForBranch(tenant, branchId)
            .Where(a => a.Createdat >= from && a.Createdat < end && keys.Contains(a.Event))
            .Select(a => new
            {
                a.Event, a.Createdat, a.Userid, a.Approvedby, a.Oldvalue, a.Newvalue, a.Notes, a.Branchid,
                party = _context.Parties.Where(p => p.Partyid == a.Partyid).Select(p => p.Partycode).FirstOrDefault(),
                bill = _context.Billheaders.Where(b => b.Billid == a.Billid).Select(b => b.Billnumber).FirstOrDefault(),
                order = _context.Orders.Where(o => o.Orderid == a.Orderid).Select(o => o.Ordernumber).FirstOrDefault(),
                item = _context.Orderdetails.IgnoreQueryFilters().Where(d => d.Orderdetailid == a.Orderdetailid)
                    .Join(_context.Items, d => d.Itemid, i => i.Itemid, (d, i) => i.Itemname).FirstOrDefault()
            }).ToListAsync();

        var users = await UserNamesAsync(reopened.Select(r => r.Reopenedby).Concat(cancelled.Select(c => c.Cancelledby))
            .Concat(audits.Select(a => a.Userid)).Concat(audits.Select(a => a.Approvedby)));
        var branches = await BranchNamesAsync(tenant);
        string? Branch(int? id) => id is int b ? branches.GetValueOrDefault(b) : null;
        string? User(int? id) => id is int u ? users.GetValueOrDefault(u) : null;

        var rows = reopened.Select(r => new ChangeRow(r.Reopenedat!.Value, "Bill reopened", r.Billnumber, null, r.Reopenreason, null, null, User(r.Reopenedby), null, Branch(r.Branchid)))
            .Concat(cancelled.Select(c => new ChangeRow(c.Cancelledat!.Value, "Bill cancelled", c.Billnumber, null, c.Cancelreason, (c.Totalamount ?? 0m).ToString("0.##"), null, User(c.Cancelledby), null, Branch(c.Branchid))))
            .Concat(audits.Select(a => new ChangeRow(a.Createdat, AuditLabels[a.Event], a.bill ?? a.order, a.party,
                string.Join(" · ", new[] { a.item, a.Notes }.Where(x => !string.IsNullOrWhiteSpace(x))), a.Oldvalue, a.Newvalue, User(a.Userid), User(a.Approvedby), Branch(a.Branchid))))
            .OrderByDescending(r => r.At)
            .ToList();
        var byKind = rows.GroupBy(r => r.Kind).Select(g => new { kind = g.Key, count = g.Count() }).OrderByDescending(x => x.count).ToList();
        return Ok(new { status = "Success", data = rows, summary = new { count = rows.Count, byKind } });
    }

    public record ChangeRow(DateTime At, string Kind, string? Reference, string? Party, string? Details, string? Oldvalue, string? Newvalue, string? By, string? Approvedby, string? Branch);

    // ================================================================ activity log

    // Every logged edit / cancel / delete (bills, orders, items, cash) and master add / edit / delete
    // between the dates (time of the change), newest first. Filters by user / page / area / action are on the page.
    [Authorize(Roles = "Admin,SuperAdmin")]
    [HttpGet("ActivityLog")]
    public async Task<IActionResult> ActivityLog(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        const int MaxRows = 5000;
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var end = to.AddDays(1);
        var logs = await _context.ActivityLogs.AsNoTracking().ForBranch(tenant, branchId)
            .Where(l => l.Createdat >= from && l.Createdat < end)
            .OrderByDescending(l => l.Createdat).ThenByDescending(l => l.Logid)
            .Take(MaxRows + 1)
            .ToListAsync();
        bool more = logs.Count > MaxRows;
        if (more) logs.RemoveAt(MaxRows);

        var users = await UserNamesAsync(logs.Select(l => l.Userid));
        var branches = await BranchNamesAsync(tenant);
        var data = logs.Select(l => new
        {
            l.Logid,
            at = l.Createdat,
            user = l.Userid is int u ? users.GetValueOrDefault(u) ?? l.Username : l.Username,
            l.Role,
            l.Page,
            l.Endpoint,
            l.Area,
            l.Module,
            l.Action,
            l.Recordid,
            l.Recordname,
            changes = ParseChanges(l.Changes),
            branch = l.Branchid is int b ? branches.GetValueOrDefault(b) : null
        }).ToList();
        return Ok(new { status = "Success", data, more, summary = new { count = data.Count } });
    }

    private sealed record LogChange(string f, string? o, string? n);

    private static List<LogChange> ParseChanges(string? json)
    {
        if (string.IsNullOrEmpty(json)) return new();
        try { return System.Text.Json.JsonSerializer.Deserialize<List<LogChange>>(json) ?? new(); }
        catch (System.Text.Json.JsonException) { return new(); }
    }

    // ================================================================ head office: branch summary

    // Every branch the caller can see (an outlet owner: all branches of the outlet) side by side,
    // plus what is open right now (occupied tables, unbilled orders).
    [Authorize(Roles = "Admin,SuperAdmin")]
    [HttpGet("BranchSummary")]
    public async Task<IActionResult> BranchSummary(DateTime? fromDate, DateTime? toDate)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var branches = await BranchNamesAsync(tenant);
        var all = await BillsIn(tenant, from, to, null)
            .Select(b => new { b.Billid, b.Branchid, b.Lifecyclestatus, b.Totalamount, b.Discount, b.Tax, b.Subtotal }).ToListAsync();
        var types = await BillOrderTypesAsync(all.Select(b => b.Billid).ToList());
        var tables = await _context.Tables.AsNoTracking().ForBranch(tenant).Where(t => t.Status == true)
            .Select(t => new { t.Branchid, t.Tablestate }).ToListAsync();
        var open = await _context.Orders.AsNoTracking().ForBranch(tenant)
            .Where(o => o.Status == "submitted" || o.Status == "printed")
            .Select(o => new { o.Branchid, o.Totalprice }).ToListAsync();

        var data = branches.OrderBy(b => b.Value).Select(br =>
        {
            var mine = all.Where(b => b.Branchid == br.Key).ToList();
            var sold = mine.Where(b => b.Lifecyclestatus != BillLifecycle.Cancelled).ToList();
            var gone = mine.Where(b => b.Lifecyclestatus == BillLifecycle.Cancelled).ToList();
            decimal net = sold.Sum(b => b.Totalamount ?? 0m);
            decimal ByType(int t) => sold.Where(b => types.GetValueOrDefault(b.Billid) == t).Sum(b => b.Totalamount ?? 0m);
            return new
            {
                branchid = br.Key,
                branch = br.Value,
                bills = sold.Count,
                gross = sold.Sum(b => b.Subtotal ?? 0m),
                discount = sold.Sum(b => b.Discount ?? 0m),
                tax = sold.Sum(b => b.Tax ?? 0m),
                net,
                avgbill = sold.Count == 0 ? 0 : Math.Round(net / sold.Count, 2),
                dinein = ByType(DineIn),
                takeaway = ByType(Takeaway),
                delivery = ByType(HomeDelivery),
                cancelledbills = gone.Count,
                cancelledamount = gone.Sum(b => b.Totalamount ?? 0m),
                tables = tables.Count(t => t.Branchid == br.Key),
                occupiednow = tables.Count(t => t.Branchid == br.Key && t.Tablestate == TableStates.Occupied),
                openorders = open.Count(o => o.Branchid == br.Key),
                openamount = open.Where(o => o.Branchid == br.Key).Sum(o => o.Totalprice ?? 0m)
            };
        }).ToList();
        decimal total = data.Sum(x => x.net);
        return Ok(new
        {
            status = "Success",
            data = data.Select(x => new { x.branchid, x.branch, x.bills, x.gross, x.discount, x.tax, x.net, x.avgbill, x.dinein, x.takeaway, x.delivery, x.cancelledbills, x.cancelledamount, x.tables, x.occupiednow, x.openorders, x.openamount, share = Pct(x.net, total) }),
            summary = new { branches = data.Count, bills = data.Sum(x => x.bills), net = total, discount = data.Sum(x => x.discount), tax = data.Sum(x => x.tax) }
        });
    }

    // ================================================================ parcel waiting time

    // Take-away and home delivery orders: time from the order to the kitchen's last update (ready, or
    // handed over). Approximate: only the latest kitchen status time is stored per item.
    [HttpGet("ParcelWaitingTime")]
    public async Task<IActionResult> ParcelWaitingTime(DateTime? fromDate, DateTime? toDate, int? targetMinutes = null, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        int target = targetMinutes is > 0 ? targetMinutes.Value : _settings.ParcelTargetMinutes;
        var types = await OrderTypeNamesAsync();
        var orders = await _context.Orders.AsNoTracking().ForBranch(tenant, branchId)
            .Where(o => (o.Ordertypeid == Takeaway || o.Ordertypeid == HomeDelivery)
                        && o.Businessdate >= from && o.Businessdate <= to && o.Status != "cancelled")
            .Select(o => new
            {
                o.Orderid, o.Ordernumber, o.Ordertypeid, o.Timedate, o.Status, o.Customerid,
                Lines = o.Orderdetails.Select(d => new { d.KOTStatus, d.Kotstatusat }).ToList(),
                Bill = _context.Billheaders.Where(b => b.Billid == o.Billingid && o.Billingid > 0).Select(b => new { b.Billnumber, b.Datetime, b.Billname }).FirstOrDefault()
            })
            .OrderByDescending(o => o.Timedate)
            .ToListAsync();
        var customerIds = orders.Where(o => o.Customerid > 0).Select(o => o.Customerid!.Value).Distinct().ToList();
        var customers = await _context.Customers.AsNoTracking().Where(c => customerIds.Contains(c.Customerid)).ToDictionaryAsync(c => c.Customerid, c => c.Name);

        var data = orders.Select(o =>
        {
            var stamped = o.Lines.Where(l => l.Kotstatusat != null && !string.IsNullOrEmpty(l.KOTStatus)).ToList();
            bool allDone = o.Lines.Count > 0 && o.Lines.All(l => l.KOTStatus == KotStatuses.ReadyToServe || l.KOTStatus == KotStatuses.PickedUp);
            DateTime? done = allDone && stamped.Count > 0 ? stamped.Max(l => l.Kotstatusat) : null;
            int? minutes = done.HasValue ? Math.Max(0, (int)Math.Round((done.Value - o.Timedate).TotalMinutes)) : null;
            return new
            {
                o.Orderid,
                o.Ordernumber,
                ordertype = o.Ordertypeid is int t ? types.GetValueOrDefault(t) : null,
                customer = o.Customerid is int c && customers.TryGetValue(c, out var n) ? n : o.Bill?.Billname,
                orderedat = o.Timedate,
                readyat = done,
                minutes,
                late = minutes.HasValue && minutes.Value > target,
                kitchen = allDone ? (o.Lines.All(l => l.KOTStatus == KotStatuses.PickedUp) ? "Handed over" : "Ready") : "In kitchen",
                bill = o.Bill?.Billnumber,
                billedat = o.Bill?.Datetime
            };
        }).ToList();
        var timed = data.Where(x => x.minutes.HasValue).Select(x => x.minutes!.Value).OrderBy(m => m).ToList();
        return Ok(new
        {
            status = "Success",
            data,
            summary = new
            {
                orders = data.Count,
                timed = timed.Count,
                target,
                avgminutes = timed.Count == 0 ? 0 : (int)Math.Round(timed.Average()),
                medianminutes = timed.Count == 0 ? 0 : timed[timed.Count / 2],
                maxminutes = timed.Count == 0 ? 0 : timed[^1],
                late = data.Count(x => x.late),
                latepercent = Pct(data.Count(x => x.late), timed.Count)
            }
        });
    }

    // ================================================================ item wise sales

    // Item Wise Sales Report: count and amount of each item on the bills of the period (cancelled bills
    // left out, as in the old item-wise report), with item code, category and share of the total.
    // Filters: order type, category, captain / cashier (the order's captain or the cashier who made the
    // bill), item name or code. With itemId: the bills that item is on (the View link).
    [HttpGet("ItemWiseSales")]
    public async Task<IActionResult> ItemWiseSales(DateTime? fromDate, DateTime? toDate, int? branchId = null,
        int? orderTypeId = null, int? categoryId = null, int? userId = null, string? itemName = null, int? itemId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (dayFrom, dayTo) = Days(fromDate, toDate);
        var rows = await (from b in BillsIn(tenant, dayFrom, dayTo, branchId).NotCancelled()
                          from d in b.Billdetails
                          join od in _context.Orderdetails on d.Orderid equals od.Orderid
                          where od.Qty > 0
                          select new
                          {
                              od.Orderdetailid,
                              b.Billid,
                              b.Billnumber,
                              b.Datetime,
                              b.CreatedBy,
                              d.Order.Ordertypeid,
                              CaptainId = d.Order.Partyid != null
                                  ? _context.Parties.Where(p => p.Partyid == d.Order.Partyid).Select(p => p.Captainid).FirstOrDefault() ?? d.Order.Waiterid
                                  : d.Order.Waiterid,
                              od.Itemid,
                              od.Qty,
                              Amount = od.Sumofprice ?? 0m
                          }).ToListAsync();
        // An order line is counted once even if the bill lists its order twice.
        rows = rows.GroupBy(r => r.Orderdetailid).Select(g => g.First()).ToList();

        // Captain / cashier dropdown: everyone on the period's bills, before that filter is applied.
        var peopleIds = rows.Select(r => (int?)r.CaptainId).Concat(rows.Select(r => r.CreatedBy)).ToList();
        var names = await UserNamesAsync(peopleIds);
        var people = names.OrderBy(n => n.Value).Select(n => new { id = n.Key, name = n.Value }).ToList();

        var itemIds = rows.Select(r => r.Itemid).Distinct().ToList();
        var items = await _context.Items.AsNoTracking().Where(i => itemIds.Contains(i.Itemid))
            .Select(i => new { i.Itemid, i.Itemname, i.Code, i.Categoryid })
            .ToDictionaryAsync(i => i.Itemid);
        var categoryIds = items.Values.Select(i => i.Categoryid).Distinct().ToList();
        var categories = await _context.Categories.AsNoTracking().Where(c => categoryIds.Contains(c.Categoryid))
            .ToDictionaryAsync(c => c.Categoryid, c => c.Categoryname);

        if (orderTypeId is > 0)
            rows = rows.Where(r => r.Ordertypeid == orderTypeId).ToList();
        if (userId is > 0)
            rows = rows.Where(r => r.CaptainId == userId || r.CreatedBy == userId).ToList();
        if (categoryId is > 0)
            rows = rows.Where(r => items.TryGetValue(r.Itemid, out var i) && i.Categoryid == categoryId).ToList();
        if (!string.IsNullOrWhiteSpace(itemName))
        {
            string text = itemName.Trim();
            rows = rows.Where(r => items.TryGetValue(r.Itemid, out var i)
                && ((i.Itemname ?? "").Contains(text, StringComparison.OrdinalIgnoreCase)
                    || (i.Code ?? "").Contains(text, StringComparison.OrdinalIgnoreCase))).ToList();
        }

        if (itemId is > 0)
        {
            var bills = rows.Where(r => r.Itemid == itemId)
                .GroupBy(r => new { r.Billid, r.Billnumber, r.Datetime })
                .OrderBy(g => g.Key.Datetime)
                .Select(g => new { billid = g.Key.Billid, billnumber = g.Key.Billnumber, datetime = g.Key.Datetime, qty = g.Sum(r => r.Qty), amount = g.Sum(r => r.Amount) })
                .ToList();
            return Ok(new { status = "Success", data = bills });
        }

        decimal total = rows.Sum(r => r.Amount);
        var data = rows.GroupBy(r => r.Itemid).Select(g =>
        {
            items.TryGetValue(g.Key, out var item);
            decimal amount = g.Sum(r => r.Amount);
            return new
            {
                itemid = g.Key,
                itemname = item?.Itemname ?? $"Item {g.Key}",
                itemcode = item?.Code,
                category = item != null ? categories.GetValueOrDefault(item.Categoryid) : null,
                count = g.Sum(r => r.Qty),
                amount,
                percentage = total == 0 ? 0 : Math.Round(amount * 100m / total, 2)
            };
        }).OrderBy(x => x.itemname).ToList();

        return Ok(new { status = "Success", data, total, totalQty = data.Sum(x => x.count), people });
    }

    // ================================================================ captain rewards

    // Captain-wise sales (a party's orders belong to the captain who opened it, like the Captain wise
    // report) with a reward of ReportSettings:CaptainRewardPercent % of the item sales.
    [HttpGet("CaptainRewards")]
    public async Task<IActionResult> CaptainRewards(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var (from, to) = Days(fromDate, toDate);
        var rows = await BillsIn(tenant, from, to, branchId).NotCancelled()
            .SelectMany(b => b.Billdetails)
            .Select(d => new
            {
                d.Orderid,
                d.Order.Partyid,
                d.Order.Ordertypeid,
                CaptainId = d.Order.Partyid != null
                    ? _context.Parties.Where(p => p.Partyid == d.Order.Partyid).Select(p => p.Captainid).FirstOrDefault() ?? d.Order.Waiterid
                    : d.Order.Waiterid,
                Amount = d.Order.Totalprice ?? 0m
            })
            .ToListAsync();
        rows = rows.GroupBy(r => r.Orderid).Select(g => g.First()).ToList();
        var partyIds = rows.Where(r => r.Partyid != null).Select(r => r.Partyid!.Value).Distinct().ToList();
        var people = await _context.Parties.AsNoTracking().Where(p => partyIds.Contains(p.Partyid)).ToDictionaryAsync(p => p.Partyid, p => p.People);
        var names = await UserNamesAsync(rows.Select(r => (int?)r.CaptainId));
        decimal percent = _settings.CaptainRewardPercent;

        var data = rows.GroupBy(r => r.CaptainId).Select(g =>
        {
            var parties = g.Where(r => r.Partyid != null).Select(r => r.Partyid!.Value).Distinct().ToList();
            decimal sales = g.Sum(r => r.Amount);
            return new
            {
                captainid = g.Key,
                captain = names.GetValueOrDefault(g.Key) ?? $"User {g.Key}",
                orders = g.Count(),
                parties = parties.Count,
                guests = parties.Sum(p => people.GetValueOrDefault(p)),
                sales,
                avgorder = g.Count() == 0 ? 0 : Math.Round(sales / g.Count(), 2),
                reward = Math.Round(sales * percent / 100m, 2)
            };
        }).OrderByDescending(x => x.sales).ToList();
        return Ok(new
        {
            status = "Success",
            data,
            summary = new { percent, captains = data.Count, sales = data.Sum(x => x.sales), reward = data.Sum(x => x.reward) }
        });
    }
}
