using FoodApiService.Models;
using FoodApiService.Service;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Controllers;

// Dine-in seat + party flow: seat board, parties and their seats, captain tables, cancel reasons,
// manager PINs, the audit log and the cancellation report. Every change is logged in dinein_audit
// and announced with the SignalR event "SeatingChanged".
[Route("api/[controller]")]
[Authorize(Roles = "Waiter,Cashier,Manager,Admin,SuperAdmin,Captain")]
public class DineinController : ControllerBase
{
    private readonly HotelContext _context;
    private readonly ITenantContext _tenant;
    private readonly DineinService _dinein;
    private readonly BillCalculator _calc;
    private readonly SeatingService _seating;

    public DineinController(HotelContext context, ITenantContext tenant, DineinService dinein, BillCalculator calc, SeatingService seating)
    {
        _seating = seating;
        _context = context;
        _tenant = tenant;
        _dinein = dinein;
        _calc = calc;
    }

    private static readonly string[] OpenStatuses = DineinService.OpenOrderStatuses;

    private BadRequestObjectResult Error(string message) => BadRequest(new { status = "Error", message });

    // ================================================================ settings + board

    [HttpGet("Settings")]
    public IActionResult GetSettings()
    {
        var s = _dinein.Settings;
        return Ok(new
        {
            status = "Success",
            data = new { s.Enabled, s.ReasonRequired, s.PinAfterKot, s.PinForPaymentChange, s.PinForComplimentary, s.PartyCodePrefix, s.CaptainSeesOwnTablesOnly, s.Colours, s.QuickNotes, s.MaxSeatsPerTable }
        });
    }

    // The seat map of the caller's branch: tables (mine or all) with their seats, the open parties on
    // them, and tables that still have open orders from before parties ("old orders").
    [HttpGet("Board")]
    public async Task<IActionResult> Board([FromQuery] bool all = false)
    {
        var tenant = await _tenant.GetAsync();
        int branchId = tenant.BranchId;
        var mine = await _dinein.MyTableIdsAsync(tenant, all);

        var floors = await _context.Floors.AsNoTracking().Where(f => f.Branchid == branchId && f.Status != false)
            .OrderBy(f => f.Floorid).Select(f => new { f.Floorid, f.Floorname }).ToListAsync();
        var tables = await _context.Tables.AsNoTracking().Where(t => t.Branchid == branchId && t.Status == true)
            .OrderBy(t => t.Floorid).ThenBy(t => t.Tableid)
            .Select(t => new { t.Tableid, t.Tablename, t.Floorid, t.Capacity, t.Tablestate }).ToListAsync();
        var tableIds = tables.Select(t => t.Tableid).ToList();
        var seats = await _context.Seats.AsNoTracking().Where(s => tableIds.Contains(s.Tableid) && s.Active)
            .OrderBy(s => s.Seatno).ToListAsync();
        var seatIds = seats.Select(s => s.Seatid).ToList();
        var occupied = await _context.PartySeats.AsNoTracking().Where(p => seatIds.Contains(p.Seatid) && p.Totime == null)
            .ToDictionaryAsync(p => p.Seatid, p => p.Partyid);

        var parties = await PartyCardsAsync(branchId, null);
        var captains = await _context.CaptainTables.AsNoTracking().Where(c => c.Branchid == branchId && c.Totime == null)
            .Join(_context.Users, c => c.Userid, u => u.Userid, (c, u) => new { c.Tableid, c.Userid, u.Username })
            .ToDictionaryAsync(c => c.Tableid);

        // Open orders taken before parties existed (or with the seat flow off): billed on the old order screen.
        var nullableIds = tableIds.Select(i => (int?)i).ToList();
        var legacy = (await _context.Orders.AsNoTracking()
                .Where(o => nullableIds.Contains(o.Tableid) && o.Partyid == null && OpenStatuses.Contains(o.Status))
                .Select(o => new { o.Tableid, o.Totalprice }).ToListAsync())
            .GroupBy(o => o.Tableid!.Value).ToDictionary(g => g.Key, g => new { count = g.Count(), amount = g.Sum(o => o.Totalprice ?? 0m) });

        var list = tables.Select(t => new
        {
            t.Tableid,
            t.Tablename,
            t.Floorid,
            t.Capacity,
            t.Tablestate,
            mine = mine == null || mine.Contains(t.Tableid),
            captainid = captains.TryGetValue(t.Tableid, out var c) ? c.Userid : (int?)null,
            captainname = captains.TryGetValue(t.Tableid, out var c2) ? c2.Username : null,
            legacyorders = legacy.TryGetValue(t.Tableid, out var l) ? l.count : 0,
            legacyamount = legacy.TryGetValue(t.Tableid, out var l2) ? l2.amount : 0m,
            seats = seats.Where(s => s.Tableid == t.Tableid).Select(s => new
            {
                s.Seatid,
                s.Seatname,
                s.Seatno,
                s.Istemp,
                partyid = occupied.TryGetValue(s.Seatid, out var pid) ? pid : (int?)null
            }).ToList()
        }).Where(t => t.mine).ToList();

        return Ok(new
        {
            status = "Success",
            data = new
            {
                myTablesOnly = mine != null,
                floors,
                tables = list,
                parties,
                settings = new { _dinein.Settings.QuickNotes, _dinein.Settings.ReasonRequired, _dinein.Settings.PinAfterKot }
            }
        });
    }

    // Open parties of the branch as cards: captain, tables, seats, people, amount (sum of open orders).
    private async Task<List<PartyCard>> PartyCardsAsync(int branchId, IReadOnlyCollection<int>? onlyIds)
    {
        var parties = await _context.Parties.AsNoTracking()
            .Where(p => p.Branchid == branchId && PartyStatus.OnSeats.Contains(p.Status))
            .Where(p => onlyIds == null || onlyIds.Contains(p.Partyid))
            .OrderBy(p => p.Openedat).ToListAsync();
        var ids = parties.Select(p => p.Partyid).ToList();
        var seatRows = await _context.PartySeats.AsNoTracking().Where(ps => ids.Contains(ps.Partyid) && ps.Totime == null)
            .Join(_context.Seats, ps => ps.Seatid, s => s.Seatid, (ps, s) => new { ps.Partyid, s.Seatid, s.Seatname, s.Seatno, s.Tableid })
            .ToListAsync();
        var tableIds = seatRows.Select(s => s.Tableid).Distinct().ToList();
        var tableNames = await _context.Tables.AsNoTracking().Where(t => tableIds.Contains(t.Tableid)).ToDictionaryAsync(t => t.Tableid, t => t.Tablename);
        var nullableIds = ids.Select(i => (int?)i).ToList();
        var orders = await _context.Orders.AsNoTracking().Where(o => nullableIds.Contains(o.Partyid) && OpenStatuses.Contains(o.Status))
            .Select(o => new { o.Partyid, o.Orderid, o.Totalprice, o.Status }).ToListAsync();
        var orderIds = orders.Select(o => o.Orderid).ToList();
        var quoted = await _context.QuotationOrders.AsNoTracking().Where(q => orderIds.Contains(q.Orderid))
            .Join(_context.Quotations.Where(q => q.Status == QuotationStatus.Open), qo => qo.Quotationid, q => q.Quotationid, (qo, q) => new { qo.Orderid, q.Quotationid })
            .ToListAsync();
        // Kitchen state of every live line (cancelled lines are filtered out globally).
        var lineStates = await _context.Orderdetails.AsNoTracking().Where(d => orderIds.Contains(d.Orderid))
            .Select(d => new { d.Orderid, d.KOTStatus }).ToListAsync();
        var captainIds = parties.Where(p => p.Captainid != null).Select(p => p.Captainid!.Value).Distinct().ToList();
        var captainNames = await _context.Users.AsNoTracking().Where(u => captainIds.Contains(u.Userid)).ToDictionaryAsync(u => u.Userid, u => u.Username);

        return parties.Select(p =>
        {
            var ps = seatRows.Where(s => s.Partyid == p.Partyid).OrderBy(s => s.Tableid).ThenBy(s => s.Seatno).ToList();
            var po = orders.Where(o => o.Partyid == p.Partyid).ToList();
            var poIds = po.Select(o => o.Orderid).ToHashSet();
            return new PartyCard
            {
                Partyid = p.Partyid,
                Partycode = p.Partycode,
                Colour = p.Colour,
                Status = p.Status,
                People = p.People,
                Captainid = p.Captainid,
                Captainname = p.Captainid is int cid ? captainNames.GetValueOrDefault(cid) : null,
                Customername = p.Customername,
                Phone = p.Phone,
                Openedat = p.Openedat,
                Orders = po.Count,
                Amount = po.Sum(o => o.Totalprice ?? 0m),
                Printed = po.Any(o => o.Status == "printed"),
                Tokenid = p.Tokenid,
                Stage = p.Status == PartyStatus.Held ? PartyStage.Held : StageOf(lineStates.Where(l => poIds.Contains(l.Orderid)).Select(l => l.KOTStatus).ToList()),
                Quotationid = quoted.Where(q => poIds.Contains(q.Orderid)).Select(q => (int?)q.Quotationid).FirstOrDefault(),
                Tables = string.Join(", ", ps.Select(s => s.Tableid).Distinct().Select(t => tableNames.GetValueOrDefault(t) ?? t.ToString())),
                Tableids = ps.Select(s => s.Tableid).Distinct().ToList(),
                Seats = ps.Select(s => new PartySeatInfo(s.Seatid, s.Seatname, s.Tableid)).ToList()
            };
        }).ToList();
    }

    // Where the party is in service, for the seat colours:
    // seated = no item yet; ordered = something still in the kitchen; ready = cooked, waiting to be served;
    // served = everything picked up. "Ready" wins over "ordered" because a waiter has to act on it.
    public static class PartyStage
    {
        public const string Seated = "seated";
        public const string Ordered = "ordered";
        public const string Ready = "ready";
        public const string Served = "served";
        // Seats kept for a called waitlist token (guests not seated yet).
        public const string Held = "held";
    }

    private static string StageOf(List<string?> kotStatuses)
    {
        if (kotStatuses.Count == 0) return PartyStage.Seated;
        if (kotStatuses.Any(k => k == KotStatuses.ReadyToServe)) return PartyStage.Ready;
        if (kotStatuses.Any(k => k != KotStatuses.PickedUp)) return PartyStage.Ordered;
        return PartyStage.Served;
    }

    public record PartySeatInfo(int Seatid, string Seatname, int Tableid);

    public class PartyCard
    {
        public int Partyid { get; set; }
        public string Partycode { get; set; } = "";
        public string? Colour { get; set; }
        public string Status { get; set; } = "";
        public int People { get; set; }
        public int? Captainid { get; set; }
        public string? Captainname { get; set; }
        public string? Customername { get; set; }
        public string? Phone { get; set; }
        public DateTime Openedat { get; set; }
        public int Orders { get; set; }
        public decimal Amount { get; set; }
        public bool Printed { get; set; }
        public int? Tokenid { get; set; }
        public string Stage { get; set; } = PartyStage.Seated;
        public int? Quotationid { get; set; }
        public string Tables { get; set; } = "";
        public List<int> Tableids { get; set; } = new();
        public List<PartySeatInfo> Seats { get; set; } = new();
    }

    [HttpGet("Parties")]
    public async Task<IActionResult> Parties([FromQuery] bool mine = false)
    {
        var tenant = await _tenant.GetAsync();
        var cards = (await PartyCardsAsync(tenant.BranchId, null)).Where(c => c.Status != PartyStatus.Held).ToList();
        if (mine)
        {
            var tables = await _dinein.MyTableIdsAsync(tenant, false);
            if (tables != null)
                cards = cards.Where(c => c.Captainid == tenant.UserId || c.Tableids.Any(tables.Contains)).ToList();
        }
        return Ok(new { status = "Success", data = cards });
    }

    // ================================================================ one party

    [HttpGet("Parties/{id}")]
    public async Task<IActionResult> Party(int id)
    {
        var tenant = await _tenant.GetAsync();
        var party = await _context.Parties.AsNoTracking().FirstOrDefaultAsync(p => p.Partyid == id && p.Branchid == tenant.BranchId);
        if (party == null)
            return NotFound(new { status = "Error", message = "Party not found" });
        var card = (await PartyCardsAsync(tenant.BranchId, new[] { id })).FirstOrDefault();

        var orders = await _context.Orders.AsNoTracking().Where(o => o.Partyid == id && o.Status != "cancelled")
            .OrderBy(o => o.Orderid).ToListAsync();
        var orderIds = orders.Select(o => o.Orderid).ToList();
        // Cancelled lines are shown struck through, so the captain sees what happened.
        var lines = await _context.Orderdetails.IgnoreQueryFilters().AsNoTracking().Where(d => orderIds.Contains(d.Orderid))
            .OrderBy(d => d.Orderdetailid).ToListAsync();
        var itemIds = lines.Select(l => l.Itemid).Distinct().ToList();
        var items = await _context.Items.AsNoTracking().Where(i => itemIds.Contains(i.Itemid)).ToDictionaryAsync(i => i.Itemid, i => i.Itemname);
        var lineSeatIds = lines.Where(l => l.Seatid != null).Select(l => l.Seatid!.Value).Distinct().ToList();
        var seatNames = await _context.Seats.AsNoTracking().Where(s => lineSeatIds.Contains(s.Seatid)).ToDictionaryAsync(s => s.Seatid, s => s.Seatname);
        var reasons = await _context.CancelReasons.AsNoTracking().Where(r => r.Branchid == tenant.BranchId).ToDictionaryAsync(r => r.Cancelreasonid, r => r.Reasonname);

        // Customer for the order screen: the one on the latest KOT, else the one given when the party was created.
        int? customerId = orders.LastOrDefault(o => o.Customerid is > 0)?.Customerid ?? party.Customerid;
        var customer = customerId == null ? null
            : await _context.Customers.ForBranch(tenant, tenant.BranchId).AsNoTracking().FirstOrDefaultAsync(c => c.Customerid == customerId);

        var activeOrderIds = orders.Where(o => OpenStatuses.Contains(o.Status)).Select(o => o.Orderid).ToList();
        object? totals = activeOrderIds.Count == 0 ? null
            : (await _calc.CalculateForOrdersAsync(tenant.BranchId, activeOrderIds, null, null)).ToResponse();

        return Ok(new
        {
            status = "Success",
            data = new
            {
                party = card ?? new PartyCard { Partyid = party.Partyid, Partycode = party.Partycode, Status = party.Status, People = party.People, Colour = party.Colour },
                customer,
                party.Notes,
                orders = orders.Select(o => new
                {
                    o.Orderid,
                    o.Ordernumber,
                    o.Status,
                    o.Timedate,
                    o.Totalprice,
                    o.Waiterid,
                    lines = lines.Where(l => l.Orderid == o.Orderid).Select(l => new
                    {
                        l.Orderdetailid,
                        l.Itemid,
                        name = items.GetValueOrDefault(l.Itemid) ?? "Item",
                        l.Qty,
                        l.Price,
                        l.Sumofprice,
                        l.Seatid,
                        seatname = l.Seatid is int sid ? seatNames.GetValueOrDefault(sid) : "All",
                        l.Note,
                        l.KOTStatus,
                        kotsent = LineCancelService.KotSent(l),
                        cooked = LineCancelService.Cooked(l),
                        cancelled = l.Cancelledat != null,
                        l.Cancelledat,
                        cancelreason = l.Cancelreasonid is int r ? reasons.GetValueOrDefault(r) : null,
                        l.Cancelnote,
                        l.Wastage
                    }).ToList()
                }).ToList(),
                totals
            }
        });
    }

    public class CreatePartyRequest
    {
        public List<int> SeatIds { get; set; } = new();
        public string? CustomerName { get; set; }
        public string? Phone { get; set; }
        public int? CustomerId { get; set; }
        public string? Notes { get; set; }
    }

    // Tap the occupied seats, "New party": people = seats tapped.
    [HttpPost("Parties")]
    public async Task<IActionResult> CreateParty([FromBody] CreatePartyRequest request)
    {
        var tenant = await _tenant.GetAsync();
        if (!_dinein.Settings.Enabled)
            return Error("The seat flow is switched off (SeatOrderingSettings:Enabled)");
        var seatIds = request.SeatIds?.Distinct().ToList() ?? new();
        if (seatIds.Count == 0)
            return Error("Tap the seats of the party first");
        var bizdate = DateOnly.FromDateTime(DateHelper.GetBusinessDate(DateTime.Now));
        if (!await _context.Workperiods.AnyAsync(w => w.Date == bizdate && w.Branchid == tenant.BranchId && w.Status == "open"))
            return Error("There are currently no open work periods");

        var seats = await _context.Seats.Where(s => seatIds.Contains(s.Seatid) && s.Branchid == tenant.BranchId && s.Active).ToListAsync();
        if (seats.Count != seatIds.Count)
            return Error("One or more seats not found");
        string? busy = await BusySeatsAsync(seatIds);
        if (busy != null)
            return Error(busy);

        string code = await _dinein.NextPartyCodeAsync(tenant.BranchId, bizdate);
        var party = new Party
        {
            Partycode = code,
            Bizdate = bizdate,
            Captainid = tenant.UserId,
            People = seats.Count,
            Colour = _dinein.ColourFor(code),
            Status = PartyStatus.Open,
            Customerid = request.CustomerId is > 0 ? request.CustomerId : null,
            Customername = Trim(request.CustomerName, 100),
            Phone = Trim(request.Phone, 20),
            Notes = request.Notes,
            Openedat = DateTime.Now,
            Createdby = tenant.UserId,
            Branchid = tenant.BranchId,
            Outletid = tenant.OutletId
        };
        _context.Parties.Add(party);
        await _context.SaveChangesAsync();
        foreach (var s in seats)
            _context.PartySeats.Add(new PartySeat { Partyid = party.Partyid, Seatid = s.Seatid, Fromtime = DateTime.Now, Branchid = party.Branchid, Outletid = party.Outletid });
        _dinein.Audit(DineinEvents.PartyCreated, party.Branchid, party.Outletid, tenant.UserId, partyId: party.Partyid,
            tableId: seats[0].Tableid, newValue: string.Join(",", seats.Select(s => s.Seatname)), notes: $"{code}, {seats.Count} people");
        if (!await SaveSeatsAsync())
        {
            // Another captain took a seat at the same moment: the party is not kept.
            _context.ChangeTracker.Clear();
            var orphan = await _context.Parties.FirstAsync(p => p.Partyid == party.Partyid);
            orphan.Status = PartyStatus.Closed;
            orphan.Closedat = DateTime.Now;
            orphan.Notes = "Not created: seat taken by another party";
            await _context.SaveChangesAsync();
            return Error("A seat was just taken by another party. Refresh and try again.");
        }
        // After the seats are safe, so a lost seat race does not leave a customer behind.
        await LinkCustomerAsync(party, tenant);
        await _seating.SeatsChangedAsync(party.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message = $"{code} seated ({seats.Count})", data = new { party.Partyid, party.Partycode, party.Colour } });
    }

    // Name in the customer master when only a phone number was given.
    private const string UnnamedCustomer = "Guest";
    private const int CustomerPhoneLength = 15;

    // The name / phone typed on the seat board belong to a customer of the master: the one picked,
    // else the one with this phone number, else a new one. The party then carries the stored name and phone.
    private async Task LinkCustomerAsync(Party party, TenantInfo tenant)
    {
        string? name = party.Customername, phone = party.Phone;
        if (phone?.Length > CustomerPhoneLength)
            phone = Trim(PhoneMatch.Digits(phone), CustomerPhoneLength);
        bool fullPhone = PhoneMatch.Digits(phone).Length >= PhoneMatch.MinDigits;

        var customers = _context.Customers.ForBranch(tenant, tenant.BranchId);
        Customer? customer = party.Customerid is int id ? await customers.FirstOrDefaultAsync(c => c.Customerid == id) : null;
        if (customer == null || string.IsNullOrWhiteSpace(customer.Contactnumber))
        {
            var samePhone = await PhoneMatch.FindAsync(customers, phone);
            if (customer == null && samePhone.Count > 0)
            {
                int match = (samePhone.FirstOrDefault(c => string.Equals(c.Name?.Trim(), name, StringComparison.OrdinalIgnoreCase)) ?? samePhone[0]).Customerid;
                customer = await customers.FirstAsync(c => c.Customerid == match);
            }
            else if (customer != null && fullPhone && samePhone.Count == 0)
                customer.Contactnumber = phone;
        }
        if (customer == null && (name != null || fullPhone))
        {
            customer = new Customer
            {
                Name = name ?? UnnamedCustomer,
                Contactnumber = phone,
                Email = "",
                Address = "",
                Branchid = party.Branchid,
                Outletid = party.Outletid
            };
            _context.Customers.Add(customer);
        }
        // Saved earlier with a phone number only: the name is known now.
        else if (customer != null && name != null && (string.IsNullOrWhiteSpace(customer.Name) || customer.Name == UnnamedCustomer))
            customer.Name = name;
        await _context.SaveChangesAsync();

        party.Customerid = customer?.Customerid;
        if (customer != null)
        {
            party.Customername = Trim(customer.Name, 100);
            party.Phone = Trim(customer.Contactnumber, 20) ?? party.Phone;
        }
        await _context.SaveChangesAsync();
    }

    public class UpdatePartyRequest
    {
        public int? People { get; set; }
        public string? CustomerName { get; set; }
        public string? Phone { get; set; }
        public int? CustomerId { get; set; }
        public string? Notes { get; set; }
    }

    [HttpPost("Parties/{id}/Update")]
    public async Task<IActionResult> UpdateParty(int id, [FromBody] UpdatePartyRequest request)
    {
        var (tenant, party, error) = await OpenPartyAsync(id);
        if (error != null) return error;
        string old = $"{party!.People} people, {party.Customername} {party.Phone}";
        if (request.People is > 0) party.People = request.People.Value;
        party.Customername = Trim(request.CustomerName, 100) ?? party.Customername;
        party.Phone = Trim(request.Phone, 20) ?? party.Phone;
        if (request.CustomerId is > 0) party.Customerid = request.CustomerId;
        if (request.Notes != null) party.Notes = request.Notes;
        _dinein.Audit(DineinEvents.PartyUpdated, party.Branchid, party.Outletid, tenant.UserId, partyId: party.Partyid,
            oldValue: old, newValue: $"{party.People} people, {party.Customername} {party.Phone}");
        await _context.SaveChangesAsync();
        await _seating.SeatsChangedAsync(party.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message = "Party updated" });
    }

    public class SeatsRequest
    {
        public List<int> SeatIds { get; set; } = new();
    }

    // Add seat: more people of the same party sit down (people count goes up by the seats added).
    [HttpPost("Parties/{id}/AddSeats")]
    public async Task<IActionResult> AddSeats(int id, [FromBody] SeatsRequest request)
    {
        var (tenant, party, error) = await OpenPartyAsync(id);
        if (error != null) return error;
        var seatIds = request.SeatIds?.Distinct().ToList() ?? new();
        var seats = await _context.Seats.Where(s => seatIds.Contains(s.Seatid) && s.Branchid == party!.Branchid && s.Active).ToListAsync();
        if (seats.Count == 0 || seats.Count != seatIds.Count)
            return Error("Choose free seats to add");
        string? busy = await BusySeatsAsync(seatIds);
        if (busy != null)
            return Error(busy);
        foreach (var s in seats)
        {
            _context.PartySeats.Add(new PartySeat { Partyid = party!.Partyid, Seatid = s.Seatid, Fromtime = DateTime.Now, Branchid = party.Branchid, Outletid = party.Outletid });
            _dinein.Audit(DineinEvents.SeatAdded, party.Branchid, party.Outletid, tenant.UserId, partyId: party.Partyid, seatId: s.Seatid, tableId: s.Tableid, newValue: s.Seatname);
        }
        party!.People += seats.Count;
        if (!await SaveSeatsAsync())
            return Error("A seat was just taken by another party. Refresh and try again.");
        await _seating.SeatsChangedAsync(party.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message = $"{string.Join(", ", seats.Select(s => s.Seatname))} added to {party.Partycode}" });
    }

    public class MoveSeatRequest
    {
        public int FromSeatId { get; set; }
        public int ToSeatId { get; set; }
    }

    // Move seat: the guest changes chairs. Items tagged to the old seat follow to the new one.
    [HttpPost("Parties/{id}/MoveSeat")]
    public async Task<IActionResult> MoveSeat(int id, [FromBody] MoveSeatRequest request)
    {
        var (tenant, party, error) = await OpenPartyAsync(id);
        if (error != null) return error;
        var link = await _context.PartySeats.FirstOrDefaultAsync(p => p.Partyid == id && p.Seatid == request.FromSeatId && p.Totime == null);
        if (link == null)
            return Error("That seat is not with this party");
        var to = await _context.Seats.FirstOrDefaultAsync(s => s.Seatid == request.ToSeatId && s.Branchid == party!.Branchid && s.Active);
        if (to == null)
            return Error("Seat not found");
        string? busy = await BusySeatsAsync(new[] { to.Seatid });
        if (busy != null)
            return Error(busy);
        var from = await _context.Seats.FirstAsync(s => s.Seatid == request.FromSeatId);

        await _dinein.EndSeatsAsync(id, new[] { from.Seatid });
        _context.PartySeats.Add(new PartySeat { Partyid = id, Seatid = to.Seatid, Fromtime = DateTime.Now, Branchid = party!.Branchid, Outletid = party.Outletid });
        var tagged = await _context.Orderdetails.Where(d => d.Seatid == from.Seatid && d.Order.Partyid == id && d.Order.Status == "submitted").ToListAsync();
        foreach (var d in tagged)
            d.Seatid = to.Seatid;
        _dinein.Audit(DineinEvents.SeatMoved, party.Branchid, party.Outletid, tenant.UserId, partyId: id, seatId: to.Seatid, tableId: to.Tableid,
            oldValue: from.Seatname, newValue: to.Seatname, notes: tagged.Count > 0 ? $"{tagged.Count} item(s) moved with the guest" : null);
        if (!await SaveSeatsAsync())
            return Error("The seat was just taken by another party. Refresh and try again.");
        await _seating.SeatsChangedAsync(party.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message = $"{party.Partycode}: {from.Seatname} moved to {to.Seatname}" });
    }

    public class TransferSeatRequest
    {
        public int SeatId { get; set; }
        public int ToPartyId { get; set; }
    }

    // Transfer seat: the guest on this seat belongs to another party. The seat and the items tagged
    // to it (not billed yet) go to that party.
    [HttpPost("Parties/{id}/TransferSeat")]
    public async Task<IActionResult> TransferSeat(int id, [FromBody] TransferSeatRequest request)
    {
        var (tenant, party, error) = await OpenPartyAsync(id);
        if (error != null) return error;
        if (request.ToPartyId == id)
            return Error("Choose another party");
        var target = await _context.Parties.FirstOrDefaultAsync(p => p.Partyid == request.ToPartyId && p.Branchid == party!.Branchid);
        if (target == null || target.Status == PartyStatus.Closed || target.Status == PartyStatus.Billed || target.Status == PartyStatus.Held)
            return Error("The other party is not open");
        var link = await _context.PartySeats.FirstOrDefaultAsync(p => p.Partyid == id && p.Seatid == request.SeatId && p.Totime == null);
        if (link == null)
            return Error("That seat is not with this party");
        var seat = await _context.Seats.FirstAsync(s => s.Seatid == request.SeatId);

        var tagged = await _context.Orderdetails.Include(d => d.Order)
            .Where(d => d.Seatid == seat.Seatid && d.Order.Partyid == id && d.Order.Status == "submitted").ToListAsync();
        Order? moved = null;
        if (tagged.Count > 0)
            moved = await _dinein.MoveLinesAsync(tagged.Select(d => (d, d.Qty)).ToList(), target, seat.Tableid, tenant.UserId, $"Seat {seat.Seatname} from {party!.Partycode}");

        // Ended first and saved, so the seat's partial unique index never sees two open links.
        link.Totime = DateTime.Now;
        await _context.SaveChangesAsync();
        _context.PartySeats.Add(new PartySeat { Partyid = target.Partyid, Seatid = seat.Seatid, Fromtime = DateTime.Now, Branchid = target.Branchid, Outletid = target.Outletid });
        party!.People = Math.Max(1, party.People - 1);
        target.People += 1;
        _dinein.Audit(DineinEvents.SeatTransferred, party.Branchid, party.Outletid, tenant.UserId, partyId: id, seatId: seat.Seatid, tableId: seat.Tableid,
            oldValue: party.Partycode, newValue: target.Partycode, notes: tagged.Count > 0 ? $"{tagged.Count} item(s) moved" : null);
        await _context.SaveChangesAsync();
        if (moved != null)
        {
            await _dinein.AddToOpenQuotationAsync(moved, tenant.UserId);
            await _context.SaveChangesAsync();
        }
        await _seating.SeatsChangedAsync(party.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message = $"{seat.Seatname} transferred from {party.Partycode} to {target.Partycode}" });
    }

    public class ReleaseSeatRequest
    {
        public int SeatId { get; set; }
    }

    // Release seat: the guest left (or the seat was tapped by mistake). The party keeps its items.
    // A party with no seat and no open order left is closed.
    [HttpPost("Parties/{id}/ReleaseSeat")]
    public async Task<IActionResult> ReleaseSeat(int id, [FromBody] ReleaseSeatRequest request)
    {
        var (tenant, party, error) = await OpenPartyAsync(id, allowBilled: true);
        if (error != null) return error;
        var seat = await _context.Seats.FirstOrDefaultAsync(s => s.Seatid == request.SeatId);
        if (seat == null || !await _context.PartySeats.AnyAsync(p => p.Partyid == id && p.Seatid == request.SeatId && p.Totime == null))
            return Error("That seat is not with this party");
        await _dinein.EndSeatsAsync(id, new[] { seat.Seatid });
        _dinein.Audit(DineinEvents.SeatReleased, party!.Branchid, party.Outletid, tenant.UserId, partyId: id, seatId: seat.Seatid, tableId: seat.Tableid, oldValue: seat.Seatname);
        await _context.SaveChangesAsync();

        bool seatsLeft = await _context.PartySeats.AnyAsync(p => p.Partyid == id && p.Totime == null);
        bool ordersLeft = await _context.Orders.AnyAsync(o => o.Partyid == id && OpenStatuses.Contains(o.Status));
        string message = $"{seat.Seatname} released";
        if (!seatsLeft && !ordersLeft)
        {
            await _dinein.CloseAsync(party, tenant.UserId, "Last seat released, no orders");
            await _context.SaveChangesAsync();
            message += $"; {party.Partycode} closed";
        }
        await _seating.SeatsChangedAsync(party.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message });
    }

    // A party with nothing to pay (no open order) is closed and its seats freed.
    [HttpPost("Parties/{id}/Close")]
    public async Task<IActionResult> CloseParty(int id)
    {
        var (tenant, party, error) = await OpenPartyAsync(id, allowBilled: true);
        if (error != null) return error;
        if (await _context.Orders.AnyAsync(o => o.Partyid == id && OpenStatuses.Contains(o.Status)))
            return Error($"{party!.Partycode} has unbilled items. Bill them, or cancel the items first.");
        await _dinein.CloseAsync(party!, tenant.UserId, "Closed by hand");
        await _context.SaveChangesAsync();
        await _seating.SeatsChangedAsync(party!.Branchid, tenant.UserId);
        return Ok(new { status = "Success", message = $"{party.Partycode} closed" });
    }

    // Extra chair beyond the table's capacity (inactive again once its party leaves it).
    [HttpPost("Tables/{tableId}/TempSeat")]
    public async Task<IActionResult> AddTempSeat(int tableId)
    {
        var tenant = await _tenant.GetAsync();
        var table = await _context.Tables.FirstOrDefaultAsync(t => t.Tableid == tableId && t.Branchid == tenant.BranchId);
        if (table == null)
            return NotFound(new { status = "Error", message = "Table not found" });
        try
        {
            // Reuse an inactive extra chair first.
            var seat = await _context.Seats.Where(s => s.Tableid == tableId && s.Istemp && !s.Active).OrderBy(s => s.Seatno).FirstOrDefaultAsync();
            if (seat != null)
            {
                seat.Active = true;
                _dinein.Audit(DineinEvents.TempSeatAdded, table.Branchid, table.Outletid, tenant.UserId, tableId: tableId, notes: seat.Seatname);
            }
            else
                seat = await _dinein.AddTempSeatAsync(table, tenant.UserId);
            await _context.SaveChangesAsync();
            await _seating.SeatsChangedAsync(table.Branchid, tenant.UserId);
            return Ok(new { status = "Success", message = $"Extra seat {seat.Seatname} added", data = new { seat.Seatid, seat.Seatname } });
        }
        catch (ApprovalException ex)
        {
            return Error(ex.Message);
        }
    }

    private async Task<(TenantInfo Tenant, Party? Party, IActionResult? Error)> OpenPartyAsync(int id, bool allowBilled = false)
    {
        var tenant = await _tenant.GetAsync();
        var party = await _context.Parties.FirstOrDefaultAsync(p => p.Partyid == id && p.Branchid == tenant.BranchId);
        if (party == null)
            return (tenant, null, NotFound(new { status = "Error", message = "Party not found" }));
        if (party.Status == PartyStatus.Closed)
            return (tenant, party, Error($"{party.Partycode} is closed"));
        if (party.Status == PartyStatus.Held)
            return (tenant, party, Error($"These seats are held for token {party.Partycode}. Seat the token first."));
        if (!allowBilled && party.Status == PartyStatus.Billed)
            return (tenant, party, Error($"The final bill of {party.Partycode} is generated"));
        return (tenant, party, null);
    }

    private async Task<string?> BusySeatsAsync(IEnumerable<int> seatIds)
    {
        var ids = seatIds.ToList();
        var blocked = await _context.Seats.AsNoTracking().Where(s => ids.Contains(s.Seatid))
            .Join(_context.Tables.Where(t => t.Tablestate == TableStates.Blocked), s => s.Tableid, t => t.Tableid, (s, t) => t.Tablename)
            .Distinct().ToListAsync();
        if (blocked.Count > 0)
            return $"{string.Join(", ", blocked)} is blocked";
        var taken = await _context.PartySeats.AsNoTracking().Where(p => ids.Contains(p.Seatid) && p.Totime == null)
            .Join(_context.Seats, p => p.Seatid, s => s.Seatid, (p, s) => new { p.Partyid, s.Seatname })
            .Join(_context.Parties, x => x.Partyid, p => p.Partyid, (x, p) => new { x.Seatname, p.Partycode, p.Status })
            .ToListAsync();
        if (taken.Count == 0)
            return null;
        return string.Join("; ", taken.GroupBy(t => (t.Partycode, t.Status)).Select(g =>
            $"{string.Join(", ", g.Select(x => x.Seatname))} " + (g.Key.Status == PartyStatus.Held ? $"held for token {g.Key.Partycode}" : $"taken by {g.Key.Partycode}")));
    }

    // false = a seat's partial unique index refused the save (taken at the same moment).
    private async Task<bool> SaveSeatsAsync()
    {
        try
        {
            await _context.SaveChangesAsync();
            return true;
        }
        catch (DbUpdateException ex) when (DineinService.IsUniqueViolation(ex))
        {
            return false;
        }
    }

    private static string? Trim(string? s, int max)
    {
        s = s?.Trim();
        if (string.IsNullOrEmpty(s)) return null;
        return s.Length > max ? s[..max] : s;
    }

    // ================================================================ captain tables

    // Captains (login users) of the branch and the tables each one has.
    [HttpGet("CaptainTables")]
    public async Task<IActionResult> CaptainTables()
    {
        var tenant = await _tenant.GetAsync();
        var captainRoles = new[] { "Captain", "Waiter", "Manager" };
        var users = await _context.Users.AsNoTracking()
            .Where(u => u.Branchid == tenant.BranchId && u.Status != false)
            .Where(u => _context.Userroles.Where(r => r.Userid == u.Userid)
                .Join(_context.Roles, ur => ur.Roleid, r => r.Roleid, (ur, r) => r.Rolename).Any(n => captainRoles.Contains(n)))
            .OrderBy(u => u.Username)
            .Select(u => new { u.Userid, u.Username })
            .ToListAsync();
        var assignments = await _context.CaptainTables.AsNoTracking().Where(c => c.Branchid == tenant.BranchId && c.Totime == null)
            .Select(c => new { c.Captaintableid, c.Userid, c.Tableid, c.Shift, c.Fromtime }).ToListAsync();
        var waiters = await _context.Waiters.AsNoTracking().Where(w => w.Branchid == tenant.BranchId && w.Userid != null)
            .Select(w => new { w.Waiterid, w.Waitername, w.Userid, w.Shift }).ToListAsync();
        return Ok(new { status = "Success", data = new { captains = users, assignments, waiters } });
    }

    public class AssignRequest
    {
        // 0 = remove the captain of these tables.
        public int UserId { get; set; }
        public List<int> TableIds { get; set; } = new();
        public string? Shift { get; set; }
    }

    // Gives tables to a captain (each table has one current captain; the previous one is ended).
    [Authorize(Roles = "Manager,Admin,SuperAdmin")]
    [HttpPost("CaptainTables")]
    public async Task<IActionResult> Assign([FromBody] AssignRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var tableIds = request.TableIds?.Distinct().ToList() ?? new();
        var tables = await _context.Tables.AsNoTracking().Where(t => tableIds.Contains(t.Tableid) && t.Branchid == tenant.BranchId).ToListAsync();
        if (tables.Count == 0 || tables.Count != tableIds.Count)
            return Error("Choose the tables");
        string? captain = null;
        if (request.UserId > 0)
        {
            captain = await _context.Users.AsNoTracking().Where(u => u.Userid == request.UserId && u.Branchid == tenant.BranchId).Select(u => u.Username).FirstOrDefaultAsync();
            if (captain == null)
                return Error("Captain not found in this branch");
        }
        var now = DateTime.Now;
        var current = await _context.CaptainTables.Where(c => tableIds.Contains(c.Tableid) && c.Totime == null).ToListAsync();
        foreach (var c in current)
            c.Totime = now;
        await _context.SaveChangesAsync();
        if (request.UserId > 0)
            foreach (var t in tables)
                _context.CaptainTables.Add(new CaptainTable
                {
                    Userid = request.UserId, Tableid = t.Tableid, Shift = Trim(request.Shift, 50), Fromtime = now,
                    Assignedby = tenant.UserId, Branchid = t.Branchid, Outletid = t.Outletid
                });
        foreach (var t in tables)
            _dinein.Audit(DineinEvents.CaptainAssigned, t.Branchid, t.Outletid, tenant.UserId, tableId: t.Tableid,
                oldValue: current.FirstOrDefault(c => c.Tableid == t.Tableid)?.Userid.ToString(), newValue: captain ?? "none", notes: request.Shift);
        await _context.SaveChangesAsync();
        await _dinein.NotifyAsync(tenant.BranchId);
        return Ok(new { status = "Success", message = captain == null ? "Captain removed" : $"{tables.Count} table(s) given to {captain}" });
    }

    // ================================================================ cancel reasons

    [HttpGet("CancelReasons")]
    public async Task<IActionResult> CancelReasons([FromQuery] bool all = false)
    {
        var tenant = await _tenant.GetAsync();
        var list = await _context.CancelReasons.AsNoTracking().Where(r => r.Branchid == tenant.BranchId && (all || r.Active))
            .OrderBy(r => r.Sortorder).ThenBy(r => r.Reasonname).ToListAsync();
        return Ok(new { status = "Success", data = list });
    }

    [Authorize(Roles = "Manager,Admin,SuperAdmin")]
    [HttpPost("CancelReasons")]
    public async Task<IActionResult> SaveCancelReason([FromBody] CancelReason reason)
    {
        var tenant = await _tenant.GetAsync();
        string name = (reason.Reasonname ?? "").Trim();
        if (name.Length == 0 || name.Length > 100)
            return Error("Enter the reason (up to 100 characters)");
        if (await _context.CancelReasons.AnyAsync(r => r.Branchid == tenant.BranchId && r.Reasonname.ToLower() == name.ToLower() && r.Cancelreasonid != reason.Cancelreasonid))
            return Error("This reason exists already");
        if (reason.Cancelreasonid > 0)
        {
            var existing = await _context.CancelReasons.FirstOrDefaultAsync(r => r.Cancelreasonid == reason.Cancelreasonid && r.Branchid == tenant.BranchId);
            if (existing == null)
                return NotFound(new { status = "Error", message = "Reason not found" });
            existing.Reasonname = name;
            existing.Active = reason.Active;
            existing.Sortorder = reason.Sortorder;
        }
        else
            _context.CancelReasons.Add(new CancelReason { Reasonname = name, Active = true, Sortorder = reason.Sortorder, Branchid = tenant.BranchId, Outletid = tenant.OutletId });
        await _context.SaveChangesAsync();
        return Ok(new { status = "Success", message = "Reason saved" });
    }

    // ================================================================ manager approval

    // Managers / admins with a PIN, for the approval dialog.
    [HttpGet("Approvers")]
    public async Task<IActionResult> Approvers()
    {
        var tenant = await _tenant.GetAsync();
        return Ok(new { status = "Success", data = await _dinein.ApproversAsync(tenant.BranchId) });
    }

    public class PinRequest
    {
        public int UserId { get; set; }
        public string? Pin { get; set; }
    }

    // Sets a manager's approval PIN (4-8 digits, stored hashed). Admins set anyone's in their branch; a manager sets their own.
    [Authorize(Roles = "Manager,Admin,SuperAdmin")]
    [HttpPost("ManagerPin")]
    public async Task<IActionResult> SetPin([FromBody] PinRequest request)
    {
        var tenant = await _tenant.GetAsync();
        string pin = (request.Pin ?? "").Trim();
        if (pin.Length < 4 || pin.Length > 8 || !pin.All(char.IsDigit))
            return Error("The PIN must be 4 to 8 digits");
        int userId = request.UserId > 0 ? request.UserId : tenant.UserId;
        if (userId != tenant.UserId && tenant.Role == "Manager")
            return Error("A manager can set only their own PIN");
        var user = await _context.Users.ForBranch(tenant).FirstOrDefaultAsync(u => u.Userid == userId);
        if (user == null)
            return NotFound(new { status = "Error", message = "User not found" });
        if (!await _dinein.IsApproverRoleAsync(user.Userid))
            return Error("Only a Manager, Admin or SuperAdmin can have an approval PIN");
        user.Managerpin = PasswordSecurity.Hash(pin);
        _dinein.Audit(DineinEvents.ManagerPinSet, tenant.BranchId, tenant.OutletId, tenant.UserId, newValue: user.Username);
        await _context.SaveChangesAsync();
        return Ok(new { status = "Success", message = $"PIN set for {user.Username}" });
    }

    public class VerifyRequest
    {
        public int ApproverId { get; set; }
        public string? Pin { get; set; }
    }

    // Lets a screen check a PIN before it sends the action (the action checks it again).
    [HttpPost("VerifyPin")]
    public async Task<IActionResult> VerifyPin([FromBody] VerifyRequest request)
    {
        var tenant = await _tenant.GetAsync();
        try
        {
            await _dinein.VerifyApproverAsync(request.ApproverId, request.Pin, tenant.BranchId);
            return Ok(new { status = "Success", message = "Approved" });
        }
        catch (ApprovalException ex)
        {
            return Error(ex.Message);
        }
    }

    // ================================================================ audit + reports

    [Authorize(Roles = "Manager,Admin,SuperAdmin,Cashier")]
    [HttpGet("Audit")]
    public async Task<IActionResult> Audit(DateTime? fromDate, DateTime? toDate, int? partyId, string? evt, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var from = (fromDate ?? DateTime.Today).Date;
        var to = (toDate ?? from).Date.AddDays(1);
        var q = _context.DineinAudits.AsNoTracking().ForBranch(tenant, branchId).Where(a => a.Createdat >= from && a.Createdat < to);
        if (partyId is > 0) q = q.Where(a => a.Partyid == partyId);
        if (!string.IsNullOrWhiteSpace(evt)) q = q.Where(a => a.Event == evt);
        var rows = await q.OrderByDescending(a => a.Createdat).Take(2000)
            .Select(a => new
            {
                a.Auditid, a.Event, a.Createdat, a.Oldvalue, a.Newvalue, a.Notes, a.Orderid, a.Billid, a.Quotationid,
                party = _context.Parties.Where(p => p.Partyid == a.Partyid).Select(p => p.Partycode).FirstOrDefault(),
                seat = _context.Seats.Where(s => s.Seatid == a.Seatid).Select(s => s.Seatname).FirstOrDefault(),
                table = _context.Tables.Where(t => t.Tableid == a.Tableid).Select(t => t.Tablename).FirstOrDefault(),
                user = _context.Users.Where(u => u.Userid == a.Userid).Select(u => u.Username).FirstOrDefault(),
                approvedby = _context.Users.Where(u => u.Userid == a.Approvedby).Select(u => u.Username).FirstOrDefault()
            }).ToListAsync();
        return Ok(new { status = "Success", data = rows });
    }

    // Cancelled items: party, table, seat, item, qty, ordered at, cancelled at, by, approved by, reason,
    // kitchen status at the cancel, bill time. Every order type is listed (take-away edits show as "Removed while editing").
    [Authorize(Roles = "Manager,Admin,SuperAdmin,Cashier,Captain")]
    [HttpGet("Reports/Cancellations")]
    public async Task<IActionResult> CancellationReport(DateTime? fromDate, DateTime? toDate, int? captainId, int? itemId, int? reasonId, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var dayFrom = (fromDate ?? DateTime.Today).Date;
        var dayTo = (toDate ?? dayFrom).Date.AddDays(1);
        var orders = _context.Orders.AsNoTracking().ForBranch(tenant, branchId);

        var q = from d in _context.Orderdetails.IgnoreQueryFilters().AsNoTracking()
                join o in orders on d.Orderid equals o.Orderid
                where d.Cancelledat != null && d.Cancelledat >= dayFrom && d.Cancelledat < dayTo
                select new { d, o };
        if (itemId is > 0) q = q.Where(x => x.d.Itemid == itemId);
        if (reasonId is > 0) q = q.Where(x => x.d.Cancelreasonid == reasonId);
        if (captainId is > 0)
            q = q.Where(x => x.o.Waiterid == captainId || _context.Parties.Any(p => p.Partyid == x.o.Partyid && p.Captainid == captainId));

        var rows = await q.OrderByDescending(x => x.d.Cancelledat).Select(x => new
        {
            x.d.Orderdetailid,
            x.o.Ordernumber,
            party = _context.Parties.Where(p => p.Partyid == x.o.Partyid).Select(p => p.Partycode).FirstOrDefault(),
            captain = _context.Users.Where(u => u.Userid == (_context.Parties.Where(p => p.Partyid == x.o.Partyid).Select(p => p.Captainid).FirstOrDefault() ?? x.o.Waiterid)).Select(u => u.Username).FirstOrDefault(),
            ordertype = _context.Ordertypes.Where(t => t.Ordertypeid == x.o.Ordertypeid).Select(t => t.Ordertypename).FirstOrDefault(),
            table = _context.Tables.Where(t => t.Tableid == x.o.Tableid).Select(t => t.Tablename).FirstOrDefault(),
            seat = x.d.Seatid == null ? (x.o.Partyid == null ? null : "All") : _context.Seats.Where(s => s.Seatid == x.d.Seatid).Select(s => s.Seatname).FirstOrDefault(),
            item = _context.Items.Where(i => i.Itemid == x.d.Itemid).Select(i => i.Itemname).FirstOrDefault(),
            x.d.Itemid,
            x.d.Qty,
            x.d.Price,
            amount = x.d.Sumofprice ?? x.d.Qty * x.d.Price,
            orderedat = x.o.Timedate,
            x.d.Cancelledat,
            cancelledby = _context.Users.Where(u => u.Userid == x.d.Cancelledby).Select(u => u.Username).FirstOrDefault(),
            approvedby = _context.Users.Where(u => u.Userid == x.d.Cancelapprovedby).Select(u => u.Username).FirstOrDefault(),
            reason = _context.CancelReasons.Where(r => r.Cancelreasonid == x.d.Cancelreasonid).Select(r => r.Reasonname).FirstOrDefault(),
            x.d.Cancelnote,
            kitchenstatus = x.d.Kotstatusatcancel,
            x.d.Wastage,
            billtime = _context.Billheaders.Where(b => b.Billid == x.o.Billingid && x.o.Billingid > 0).Select(b => (DateTime?)b.Datetime).FirstOrDefault(),
            billnumber = _context.Billheaders.Where(b => b.Billid == x.o.Billingid && x.o.Billingid > 0).Select(b => b.Billnumber).FirstOrDefault()
        }).Take(5000).ToListAsync();

        var data = rows.Select(r => new CancellationRow(r.Orderdetailid, r.Ordernumber, r.party, r.captain, r.ordertype, r.table, r.seat,
            r.item, r.Itemid, r.Qty, r.Price, r.amount, r.orderedat, r.Cancelledat, r.cancelledby, r.approvedby, r.reason, r.Cancelnote,
            r.kitchenstatus, r.Wastage, r.billtime, r.billnumber, false)).ToList();

        // Whole orders cancelled (Orders/CancelOrder): their items are not marked one by one, so they are listed from the
        // order. When / who come from the OrderCancelled audit; orders cancelled before that audit existed use their
        // business date (cancelled at / by unknown). Cancel reasons are only on item cancels, so a reason filter skips these.
        if (!(reasonId is > 0))
        {
            var audits = await _context.DineinAudits.AsNoTracking().ForBranch(tenant, branchId)
                .Where(a => a.Event == DineinEvents.OrderCancelled && a.Orderid != null)
                .Select(a => new { a.Orderid, a.Createdat, a.Userid }).ToListAsync();
            var auditByOrder = audits.GroupBy(a => a.Orderid!.Value).ToDictionary(g => g.Key, g => g.OrderBy(a => a.Createdat).First());
            var auditedInRange = auditByOrder.Values.Where(a => a.Createdat >= dayFrom && a.Createdat < dayTo).Select(a => a.Orderid!.Value).ToList();
            var auditedAll = auditByOrder.Keys.ToList();

            var cancelledOrders = orders.Where(o => o.Status == "cancelled" &&
                (auditedInRange.Contains(o.Orderid) ||
                 (!auditedAll.Contains(o.Orderid) && o.Businessdate >= dayFrom && o.Businessdate < dayTo)));
            if (captainId is > 0)
                cancelledOrders = cancelledOrders.Where(o => o.Waiterid == captainId || _context.Parties.Any(p => p.Partyid == o.Partyid && p.Captainid == captainId));

            var wq = from d in _context.Orderdetails.AsNoTracking()
                     join o in cancelledOrders on d.Orderid equals o.Orderid
                     select new { d, o };
            if (itemId is > 0) wq = wq.Where(x => x.d.Itemid == itemId);
            var whole = await wq.Select(x => new
            {
                x.d.Orderdetailid,
                x.o.Orderid,
                x.o.Ordernumber,
                party = _context.Parties.Where(p => p.Partyid == x.o.Partyid).Select(p => p.Partycode).FirstOrDefault(),
                captain = _context.Users.Where(u => u.Userid == (_context.Parties.Where(p => p.Partyid == x.o.Partyid).Select(p => p.Captainid).FirstOrDefault() ?? x.o.Waiterid)).Select(u => u.Username).FirstOrDefault(),
                ordertype = _context.Ordertypes.Where(t => t.Ordertypeid == x.o.Ordertypeid).Select(t => t.Ordertypename).FirstOrDefault(),
                table = _context.Tables.Where(t => t.Tableid == x.o.Tableid).Select(t => t.Tablename).FirstOrDefault(),
                seat = x.d.Seatid == null ? (x.o.Partyid == null ? null : "All") : _context.Seats.Where(s => s.Seatid == x.d.Seatid).Select(s => s.Seatname).FirstOrDefault(),
                item = _context.Items.Where(i => i.Itemid == x.d.Itemid).Select(i => i.Itemname).FirstOrDefault(),
                x.d.Itemid, x.d.Qty, x.d.Price,
                amount = x.d.Sumofprice ?? x.d.Qty * x.d.Price,
                orderedat = x.o.Timedate,
                x.o.Remarks,
                x.d.KOTStatus, x.d.Kotsentat,
                billtime = _context.Billheaders.Where(b => b.Billid == x.o.Billingid && x.o.Billingid > 0).Select(b => (DateTime?)b.Datetime).FirstOrDefault(),
                billnumber = _context.Billheaders.Where(b => b.Billid == x.o.Billingid && x.o.Billingid > 0).Select(b => b.Billnumber).FirstOrDefault()
            }).Take(5000).ToListAsync();

            var userIds = audits.Where(a => a.Userid != null).Select(a => a.Userid!.Value).Distinct().ToList();
            var userNames = await _context.Users.AsNoTracking().Where(u => userIds.Contains(u.Userid)).ToDictionaryAsync(u => u.Userid, u => u.Username);
            foreach (var w in whole)
            {
                auditByOrder.TryGetValue(w.Orderid, out var audit);
                string kitchen = w.Kotsentat != null || !string.IsNullOrEmpty(w.KOTStatus) ? (string.IsNullOrEmpty(w.KOTStatus) ? "sent" : w.KOTStatus) : "notsent";
                data.Add(new CancellationRow(w.Orderdetailid, w.Ordernumber, w.party, w.captain, w.ordertype, w.table, w.seat,
                    w.item, w.Itemid, w.Qty, w.Price, w.amount, w.orderedat, audit?.Createdat,
                    audit?.Userid is int uid ? userNames.GetValueOrDefault(uid) : null, null,
                    "Whole order cancelled", w.Remarks, kitchen, false, w.billtime, w.billnumber, true));
            }
            data = data.OrderByDescending(r => r.Cancelledat ?? r.Orderedat).ToList();
        }

        return Ok(new
        {
            status = "Success",
            data,
            summary = new
            {
                lines = data.Count,
                qty = data.Sum(r => r.Qty),
                amount = data.Sum(r => r.Amount),
                wastageAmount = data.Where(r => r.Wastage).Sum(r => r.Amount)
            }
        });
    }

    // One row of the Cancellation Report (camelCase in JSON: orderdetailid ... wholeorder).
    public record CancellationRow(int Orderdetailid, string? Ordernumber, string? Party, string? Captain, string? Ordertype,
        string? Table, string? Seat, string? Item, int Itemid, int Qty, decimal Price, decimal Amount, DateTime Orderedat,
        DateTime? Cancelledat, string? Cancelledby, string? Approvedby, string? Reason, string? Cancelnote, string? Kitchenstatus,
        bool Wastage, DateTime? Billtime, string? Billnumber, bool Wholeorder);
}
