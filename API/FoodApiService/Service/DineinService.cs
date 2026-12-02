using FoodApiService.Models;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace FoodApiService.Service;

// appsettings "SeatOrderingSettings": the dine-in seat + party flow.
public class SeatOrderingSettings
{
    // false = the dine-in screens work as before (tables, merge, transfer, guest split).
    public bool Enabled { get; set; } = true;

    // A cancel needs a reason from the cancel_reason master.
    public bool ReasonRequired { get; set; } = true;

    // Cancelling an item whose KOT has printed needs a manager's PIN.
    public bool PinAfterKot { get; set; } = true;

    // Changing a settled bill's payment mode needs a manager's PIN.
    public bool PinForPaymentChange { get; set; } = true;

    // Closing a bill as complimentary (billing screen, final bill, settling a printed bill) needs a manager's PIN.
    public bool PinForComplimentary { get; set; } = true;

    // Party codes: P1, P2 ... per branch and business day.
    public string PartyCodePrefix { get; set; } = "P";

    // true = captains (and waiters) see only the tables assigned to them (managers / admins see all).
    // Off by default: everyone sees every table; the captain of a table is shown on its card.
    public bool CaptainSeesOwnTablesOnly { get; set; } = false;

    // Party colours, used in turn (P1 = first colour ...). Defaults are filled in after binding
    // (a list default here would get the appsettings values added to it, giving every value twice).
    public List<string>? Colours { get; set; }

    // One-tap note chips on the order screen.
    public List<string>? QuickNotes { get; set; }

    public static readonly List<string> DefaultColours = new() { "#2563eb", "#16a34a", "#d97706", "#9333ea", "#0891b2", "#db2777", "#65a30d", "#ea580c" };
    public static readonly List<string> DefaultQuickNotes = new() { "Less spicy", "No onion", "No garlic", "Less oil", "Extra hot", "Parcel" };

    // Most seats a table can have (also the limit for extra chairs).
    public int MaxSeatsPerTable { get; set; } = 52;
}

public class ApprovalException : Exception
{
    public ApprovalException(string message) : base(message) { }
}

// Seats, parties, captain tables, manager approval and the dine-in audit log.
public class DineinService
{
    public const string SeatingChanged = "SeatingChanged";
    public const string PartyDoc = "PARTY";
    public static readonly string[] ApproverRoles = { "Manager", "Admin", "SuperAdmin" };
    public static readonly string[] OpenOrderStatuses = { "submitted", "printed" };

    private readonly HotelContext _context;
    private readonly IHubContext<KOTNotificationHub> _hub;
    private readonly DocumentNumberService _numbers;
    private readonly ILogger<DineinService> _logger;

    public SeatOrderingSettings Settings { get; }

    public DineinService(HotelContext context, IHubContext<KOTNotificationHub> hub, DocumentNumberService numbers, IConfiguration configuration, ILogger<DineinService> logger)
    {
        _context = context;
        _hub = hub;
        _numbers = numbers;
        _logger = logger;
        Settings = configuration.GetSection("SeatOrderingSettings").Get<SeatOrderingSettings>() ?? new SeatOrderingSettings();
        if (Settings.Colours is not { Count: > 0 }) Settings.Colours = SeatOrderingSettings.DefaultColours;
        if (Settings.QuickNotes == null) Settings.QuickNotes = SeatOrderingSettings.DefaultQuickNotes;
    }

    // ---------------------------------------------------------------- seats

    // "T1" -> "1", "Table1" -> "1", "Table 12" -> "12", "T-5" -> "5", "Family" -> "Family", "Terrace" -> "Terrace".
    // Only a leading "T" / "Table" followed by a number is dropped (same rule as RestroDB.sql).
    public static string SeatPrefix(Table table)
    {
        string name = (table.Tablename ?? "").Trim();
        if (name.Length == 0)
            name = table.Tableid.ToString();
        var m = System.Text.RegularExpressions.Regex.Match(name, @"^(?:table|t)[\s_-]*(\d.*)$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        if (m.Success)
            name = m.Groups[1].Value;
        return name.Length > 24 ? name[..24] : name;
    }

    // 1 -> A ... 26 -> Z, 27 -> AA, 28 -> AB ...
    public static string SeatLetter(int no) =>
        no <= 26 ? ((char)('A' + no - 1)).ToString() : ((char)('A' + (no - 1) / 26 - 1)).ToString() + (char)('A' + (no - 1) % 26);

    // Seats follow the capacity: missing ones are added (or made active again), extra ones made inactive.
    // Returns an error when the capacity would drop below seats that are in use. No save.
    public async Task<string?> SyncSeatsAsync(Table table, int? userId)
    {
        int capacity = Math.Clamp(table.Capacity, 1, Settings.MaxSeatsPerTable);
        var seats = await _context.Seats.Where(s => s.Tableid == table.Tableid).ToListAsync();
        var permanent = seats.Where(s => !s.Istemp).ToList();

        var dropping = permanent.Where(s => s.Seatno > capacity && s.Active).ToList();
        if (dropping.Count > 0)
        {
            var ids = dropping.Select(s => s.Seatid).ToList();
            if (await _context.PartySeats.AnyAsync(p => ids.Contains(p.Seatid) && p.Totime == null))
                return $"Seats {string.Join(", ", dropping.Select(s => s.Seatname))} are occupied. Release them before reducing the capacity.";
            foreach (var s in dropping)
                s.Active = false;
            Audit(DineinEvents.SeatsDeactivated, table.Branchid, table.Outletid, userId, tableId: table.Tableid,
                notes: string.Join(", ", dropping.Select(s => s.Seatname)));
        }

        string prefix = SeatPrefix(table);
        var added = new List<string>();
        for (int no = 1; no <= capacity; no++)
        {
            var seat = permanent.FirstOrDefault(s => s.Seatno == no);
            if (seat != null)
            {
                if (!seat.Active)
                {
                    seat.Active = true;
                    added.Add(seat.Seatname);
                }
                continue;
            }
            if (seats.Any(s => s.Seatno == no))
                continue; // a temporary seat took this number; it keeps it
            var created = new Seat
            {
                Tableid = table.Tableid,
                Seatno = no,
                Seatname = prefix + SeatLetter(no),
                Active = true,
                Createdat = DateTime.Now,
                Branchid = table.Branchid,
                Outletid = table.Outletid
            };
            _context.Seats.Add(created);
            added.Add(created.Seatname);
        }
        if (added.Count > 0)
            Audit(DineinEvents.SeatsCreated, table.Branchid, table.Outletid, userId, tableId: table.Tableid, notes: string.Join(", ", added));
        return null;
    }

    // An extra chair at the table (beyond its capacity), inactive again once its party leaves it.
    public async Task<Seat> AddTempSeatAsync(Table table, int? userId)
    {
        int next = (await _context.Seats.Where(s => s.Tableid == table.Tableid).MaxAsync(s => (int?)s.Seatno) ?? 0) + 1;
        if (next > Settings.MaxSeatsPerTable)
            throw new ApprovalException($"A table can have at most {Settings.MaxSeatsPerTable} seats");
        var seat = new Seat
        {
            Tableid = table.Tableid,
            Seatno = next,
            Seatname = SeatPrefix(table) + SeatLetter(next),
            Active = true,
            Istemp = true,
            Createdat = DateTime.Now,
            Branchid = table.Branchid,
            Outletid = table.Outletid
        };
        _context.Seats.Add(seat);
        Audit(DineinEvents.TempSeatAdded, table.Branchid, table.Outletid, userId, tableId: table.Tableid, notes: seat.Seatname);
        return seat;
    }

    // ---------------------------------------------------------------- parties

    public async Task<string> NextPartyCodeAsync(int branchId, DateOnly bizdate)
    {
        int value = await _numbers.NextValueAsync(PartyDoc, branchId, bizdate);
        return (Settings.PartyCodePrefix ?? "P") + value;
    }

    public string ColourFor(string partyCode)
    {
        var colours = Settings.Colours is { Count: > 0 } c ? c : SeatOrderingSettings.DefaultColours;
        string digits = new(partyCode.Where(char.IsDigit).ToArray());
        int n = int.TryParse(digits, out var v) ? v : partyCode.Length;
        return colours[(Math.Max(n, 1) - 1) % colours.Count];
    }

    // Ends the party's seats (temporary seats become inactive). No save.
    public async Task EndSeatsAsync(int partyId, IEnumerable<int>? onlySeatIds = null)
    {
        var now = DateTime.Now;
        var only = onlySeatIds?.ToHashSet();
        var links = await _context.PartySeats.Where(p => p.Partyid == partyId && p.Totime == null).ToListAsync();
        foreach (var link in links.Where(l => only == null || only.Contains(l.Seatid)))
            link.Totime = now;
        var ended = links.Where(l => l.Totime == now).Select(l => l.Seatid).ToList();
        var temps = await _context.Seats.Where(s => ended.Contains(s.Seatid) && s.Istemp && s.Active).ToListAsync();
        foreach (var s in temps)
            s.Active = false;
    }

    // After bills are settled / cancelled: parties with no open orders left are closed and their seats freed.
    // Never throws: billing must not fail because of seating bookkeeping.
    public async Task CloseFinishedPartiesAsync(IEnumerable<int?> partyIds, int? userId)
    {
        try
        {
            var ids = partyIds.Where(p => p.HasValue).Select(p => p!.Value).Distinct().ToList();
            if (ids.Count == 0)
                return;
            var parties = await _context.Parties.Where(p => ids.Contains(p.Partyid) && p.Status != PartyStatus.Closed).ToListAsync();
            var closed = new List<Party>();
            foreach (var party in parties)
            {
                bool open = await _context.Orders.AnyAsync(o => o.Partyid == party.Partyid && OpenOrderStatuses.Contains(o.Status));
                if (open)
                {
                    // Bill printed (locked) but not paid yet.
                    bool billed = await _context.Orders.AnyAsync(o => o.Partyid == party.Partyid && o.Status == "printed");
                    if (billed && party.Status != PartyStatus.Billed)
                        party.Status = PartyStatus.Billed;
                    continue;
                }
                await CloseAsync(party, userId, "Bill settled");
                closed.Add(party);
            }
            await _context.SaveChangesAsync();
            foreach (var b in parties.Select(p => p.Branchid).Distinct())
                await NotifyAsync(b);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Closing parties after billing failed");
        }
    }

    public async Task CloseAsync(Party party, int? userId, string notes)
    {
        party.Status = PartyStatus.Closed;
        party.Closedat = DateTime.Now;
        await EndSeatsAsync(party.Partyid);
        Audit(DineinEvents.PartyClosed, party.Branchid, party.Outletid, userId, partyId: party.Partyid, notes: notes);
    }

    // Open quotations that hold any of these orders.
    public Task<List<Quotation>> OpenQuotationsOfOrdersAsync(IEnumerable<int> orderIds)
    {
        var ids = orderIds.ToList();
        return _context.Quotations
            .Where(q => q.Status == QuotationStatus.Open && _context.QuotationOrders.Any(x => x.Quotationid == q.Quotationid && ids.Contains(x.Orderid)))
            .ToListAsync();
    }

    // A new KOT for a party already on an open quotation joins it (auto re-quote, revision + 1). No save.
    public async Task AddToOpenQuotationAsync(Order order, int? userId)
    {
        if (order.Partyid == null)
            return;
        var partyOrderIds = await _context.Orders.Where(o => o.Partyid == order.Partyid && o.Orderid != order.Orderid).Select(o => o.Orderid).ToListAsync();
        var quote = (await OpenQuotationsOfOrdersAsync(partyOrderIds)).FirstOrDefault();
        if (quote == null)
            return;
        _context.QuotationOrders.Add(new QuotationOrder { Quotationid = quote.Quotationid, Orderid = order.Orderid, Branchid = quote.Branchid, Outletid = quote.Outletid });
        quote.Revision++;
        quote.Updatedat = DateTime.Now;
        Audit(DineinEvents.QuotationChanged, quote.Branchid, quote.Outletid, userId, partyId: order.Partyid, orderId: order.Orderid,
            quotationId: quote.Quotationid, notes: $"Items added after quotation, revision {quote.Revision}");
    }

    // Moves lines (whole or part quantity) of unbilled orders into ONE new order of the target party.
    // Totals move with the lines (prices stay as ordered), so bills are calculated as usual. No save.
    public async Task<Order> MoveLinesAsync(IReadOnlyCollection<(Orderdetail Line, int Qty)> moves, Party target, int targetTableId, int userId, string comment)
    {
        var first = moves.First().Line.Order;
        int branchId = target.Branchid.GetValueOrDefault();
        var order = new Order
        {
            Waiterid = first.Waiterid,
            Ordernumber = await _numbers.NextAsync(DocumentNumberService.Order, branchId, first.Businessdate ?? DateHelper.GetBusinessDate(DateTime.Now)),
            Tableid = targetTableId > 0 ? targetTableId : first.Tableid,
            Timedate = DateTime.Now,
            Customerid = first.Customerid,
            Totalprice = 0m,
            Status = "submitted",
            Billingid = 0,
            Ordertypeid = first.Ordertypeid,
            Comments = comment.Length > 100 ? comment[..100] : comment,
            Partyid = target.Partyid,
            Branchid = target.Branchid,
            Outletid = target.Outletid,
            Createdby = userId,
            Businessdate = first.Businessdate
        };
        _context.Orders.Add(order);

        var wholeMoves = moves.Where(m => m.Qty >= m.Line.Qty).Select(m => m.Line.Orderdetailid).ToHashSet();
        var sources = moves.Select(m => m.Line.Order).Distinct().ToList();

        foreach (var (line, qty) in moves)
        {
            var source = line.Order;
            decimal amount = qty * line.Price;
            if (qty >= line.Qty)
            {
                line.Order = order;
                amount = line.Sumofprice ?? line.Qty * line.Price;
            }
            else
            {
                line.Qty -= qty;
                line.Sumofprice = line.Qty * line.Price;
                order.Orderdetails.Add(new Orderdetail
                {
                    Itemid = line.Itemid,
                    Qty = qty,
                    Price = line.Price,
                    Sumofprice = amount,
                    KOTStatus = line.KOTStatus,
                    Kotstatusat = line.Kotstatusat,
                    Kotsentat = line.Kotsentat,
                    Seatid = line.Seatid,
                    Note = line.Note,
                    Branchid = line.Branchid,
                    Outletid = line.Outletid
                });
            }
            source.Totalprice = (source.Totalprice ?? 0m) - amount;
            order.Totalprice = (order.Totalprice ?? 0m) + amount;
        }

        // A source order left with no line is closed (its lines live on in the new order).
        foreach (var source in sources)
        {
            int remaining = await _context.Orderdetails.CountAsync(d => d.Orderid == source.Orderid && !wholeMoves.Contains(d.Orderdetailid));
            if (remaining == 0)
            {
                source.Status = "cancelled";
                source.Remarks = "Items moved to " + order.Ordernumber;
                source.Totalprice = 0m;
            }
        }
        return order;
    }

    // ---------------------------------------------------------------- captains

    public async Task<bool> IsApproverRoleAsync(int userId) =>
        await _context.Userroles.Where(r => r.Userid == userId)
            .Join(_context.Roles, ur => ur.Roleid, r => r.Roleid, (ur, r) => r.Rolename)
            .AnyAsync(n => ApproverRoles.Contains(n));

    // Table ids the user sees on the dine-in board; null = every table.
    public async Task<List<int>?> MyTableIdsAsync(TenantInfo tenant, bool all)
    {
        if (all || !Settings.CaptainSeesOwnTablesOnly || ApproverRoles.Contains(tenant.Role))
            return null;
        var mine = await _context.CaptainTables.Where(c => c.Userid == tenant.UserId && c.Totime == null && c.Branchid == tenant.BranchId)
            .Select(c => c.Tableid).ToListAsync();
        return mine.Count == 0 ? null : mine;
    }

    // ---------------------------------------------------------------- approval

    // Checks a manager's PIN. Returns the approver's user id; throws ApprovalException when it fails.
    public async Task<int> VerifyApproverAsync(int? approverId, string? pin, int branchId)
    {
        if (approverId is not > 0 || string.IsNullOrWhiteSpace(pin))
            throw new ApprovalException("Manager approval is needed: choose the manager and enter the PIN");
        var user = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Userid == approverId && u.Status != false);
        if (user == null || !await IsApproverRoleAsync(user.Userid))
            throw new ApprovalException("The approver must be a Manager, Admin or SuperAdmin");
        if (user.Branchid != branchId && !await _context.Userroles.AnyAsync(r => r.Userid == user.Userid && r.Roleid == 1))
            throw new ApprovalException("The approver belongs to another branch");
        if (string.IsNullOrEmpty(user.Managerpin))
            throw new ApprovalException($"{user.Username} has no approval PIN yet (Master > Dine-in setup > Manager PIN)");
        if (!PasswordSecurity.Verify(user.Managerpin, pin.Trim()))
            throw new ApprovalException("Wrong PIN");
        return user.Userid;
    }

    // Managers / admins of the branch who can approve (with a PIN set).
    public async Task<List<object>> ApproversAsync(int branchId) =>
        (await _context.Users.AsNoTracking()
            .Where(u => u.Status != false && u.Managerpin != null && (u.Branchid == branchId ||
                _context.Userroles.Any(r => r.Userid == u.Userid && r.Roleid == 1)))
            .Where(u => _context.Userroles.Where(r => r.Userid == u.Userid)
                .Join(_context.Roles, ur => ur.Roleid, r => r.Roleid, (ur, r) => r.Rolename)
                .Any(n => ApproverRoles.Contains(n)))
            .OrderBy(u => u.Username)
            .Select(u => new { userid = u.Userid, username = u.Username })
            .ToListAsync()).Cast<object>().ToList();

    // ---------------------------------------------------------------- table states

    // Seat flow: a table's stored state follows its seats, so the waitlist, the old table screens and
    // the reports agree with the seat board. Occupied = a party sits there (or an old party-less order
    // is open on it); Reserved = only seats held for a called token; Available = nothing.
    // Blocked and inactive tables are left alone. Writes a table_history row per change. No save.
    public const string SeatSyncNote = "Seats changed";

    public async Task SyncTableStatesAsync(int branchId, int? userId)
    {
        var tables = await _context.Tables
            .Where(t => t.Branchid == branchId && t.Status == true && t.Tablestate != TableStates.Blocked)
            .ToListAsync();
        if (tables.Count == 0)
            return;
        var tableIds = tables.Select(t => t.Tableid).ToList();
        var onSeats = await _context.PartySeats.AsNoTracking()
            .Where(ps => ps.Totime == null)
            .Join(_context.Seats.Where(s => tableIds.Contains(s.Tableid)), ps => ps.Seatid, s => s.Seatid, (ps, s) => new { ps.Partyid, s.Tableid })
            .Join(_context.Parties, x => x.Partyid, p => p.Partyid, (x, p) => new { x.Tableid, p.Status })
            .ToListAsync();
        var nullableIds = tableIds.Select(i => (int?)i).ToList();
        var legacy = (await _context.Orders.AsNoTracking()
                .Where(o => o.Partyid == null && nullableIds.Contains(o.Tableid) && OpenOrderStatuses.Contains(o.Status))
                .Select(o => o.Tableid!.Value).Distinct().ToListAsync())
            .ToHashSet();

        var now = DateTime.Now;
        foreach (var table in tables)
        {
            var here = onSeats.Where(x => x.Tableid == table.Tableid).ToList();
            string next = here.Any(x => x.Status != PartyStatus.Held) || legacy.Contains(table.Tableid) ? TableStates.Occupied
                : here.Count > 0 ? TableStates.Reserved
                : TableStates.Available;
            if (table.Tablestate == next)
                continue;
            // Reserved by hand (Waitlist > table > Reserve) stays reserved: only a state this sync set is undone.
            if (table.Tablestate == TableStates.Reserved && next == TableStates.Available)
            {
                string? last = await _context.TableHistories.AsNoTracking().Where(h => h.Tableid == table.Tableid)
                    .OrderByDescending(h => h.Historyid).Select(h => h.Notes).FirstOrDefaultAsync();
                if (last != SeatSyncNote)
                    continue;
            }
            _context.TableHistories.Add(new TableHistory
            {
                Tableid = table.Tableid,
                Event = TableEvents.StateChanged,
                Fromstate = table.Tablestate,
                Tostate = next,
                Notes = SeatSyncNote,
                Userid = userId,
                Createdat = now,
                Branchid = table.Branchid,
                Outletid = table.Outletid
            });
            table.Tablestate = next;
            table.Statesince = now;
        }
    }

    // ---------------------------------------------------------------- audit + live

    public void Audit(string evt, int? branchId, int? outletId, int? userId, int? partyId = null, int? seatId = null, int? tableId = null,
        int? orderId = null, int? orderDetailId = null, int? quotationId = null, int? billId = null, int? approvedBy = null,
        string? oldValue = null, string? newValue = null, string? notes = null)
    {
        _context.DineinAudits.Add(new DineinAudit
        {
            Event = evt,
            Partyid = partyId,
            Seatid = seatId,
            Tableid = tableId,
            Orderid = orderId,
            Orderdetailid = orderDetailId,
            Quotationid = quotationId,
            Billid = billId,
            Userid = userId,
            Approvedby = approvedBy,
            Oldvalue = Cut(oldValue, 200),
            Newvalue = Cut(newValue, 200),
            Notes = notes,
            Createdat = DateTime.Now,
            Branchid = branchId,
            Outletid = outletId
        });
    }

    private static string? Cut(string? s, int max) => s == null ? null : s.Length > max ? s[..max] : s;

    // Tells the branch's dine-in, order and club-bill screens to refresh.
    public async Task NotifyAsync(int? branchId)
    {
        try
        {
            await _hub.Clients.Groups(KOTNotificationHub.GroupsFor(branchId)).SendAsync(SeatingChanged, new { branchId });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "SeatingChanged notification failed");
        }
    }

    public static bool IsUniqueViolation(DbUpdateException ex) =>
        ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };
}
