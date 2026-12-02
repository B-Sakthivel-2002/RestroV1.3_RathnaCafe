using System.Text;
using FoodApiService.Models;
using FoodApiService.Service;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Controllers;

// Club bills: the cashier ticks the parties that are together and clubs them into one quotation.
// A quotation has no bill number and can still change (parties, discount, split by seat / item);
// Bill/FinalizeQuotation turns it into the final, locked bill. Amounts always come from BillCalculator.
[Route("api/[controller]")]
[Authorize(Roles = "Cashier,Manager,Admin,SuperAdmin,Captain")]
public class QuotationsController : ControllerBase
{
    private readonly HotelContext _context;
    private readonly ITenantContext _tenant;
    private readonly DineinService _dinein;
    private readonly BillCalculator _calc;

    public QuotationsController(HotelContext context, ITenantContext tenant, DineinService dinein, BillCalculator calc)
    {
        _context = context;
        _tenant = tenant;
        _dinein = dinein;
        _calc = calc;
    }

    private BadRequestObjectResult Error(string message) => BadRequest(new { status = "Error", message });

    // Clubbing joins the orders and amounts of two or more parties into one bill; a single party is
    // billed on its own order screen like a table.
    public const string ClubNeedsTwo = "Clubbing needs at least two parties. A single party is billed on its own order screen.";

    public class QuoteRequest
    {
        public List<int> PartyIds { get; set; } = new();
        public int? DiscountId { get; set; }
        // Amount for the "customize" discount.
        public decimal? CustomDiscount { get; set; }
        public string? Notes { get; set; }
    }

    // Live total of ticked parties (no quotation saved): people, amount, tax, total.
    [HttpPost("Preview")]
    public async Task<IActionResult> Preview([FromBody] QuoteRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var ids = request.PartyIds?.Distinct().ToList() ?? new();
        var orderIds = await UnbilledOrderIdsAsync(tenant.BranchId, ids, null);
        int people = await _context.Parties.Where(p => ids.Contains(p.Partyid) && p.Branchid == tenant.BranchId).SumAsync(p => p.People);
        object? totals = orderIds.Count == 0 ? null
            : (await _calc.CalculateForOrdersAsync(tenant.BranchId, orderIds, request.DiscountId, (double?)request.CustomDiscount)).ToResponse();
        return Ok(new { status = "Success", data = new { people, orders = orderIds.Count, totals } });
    }

    // Club the ticked parties into one quotation (their unbilled orders).
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] QuoteRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var ids = request.PartyIds?.Distinct().ToList() ?? new();
        if (ids.Count < 2)
            return Error(ClubNeedsTwo);
        var parties = await _context.Parties.Where(p => ids.Contains(p.Partyid) && p.Branchid == tenant.BranchId).ToListAsync();
        if (parties.Count != ids.Count || parties.Any(p => p.Status == PartyStatus.Closed || p.Status == PartyStatus.Billed || p.Status == PartyStatus.Held))
            return Error("Only open parties can be clubbed");
        var orderIds = await UnbilledOrderIdsAsync(tenant.BranchId, ids, null);
        if (orderIds.Count == 0)
            return Error("These parties have nothing to bill");
        // An order can be on one open quotation only: the parties leave their old quotation.
        await DetachAsync(orderIds, tenant.UserId);

        var quote = new Quotation
        {
            Bizdate = DateOnly.FromDateTime(DateHelper.GetBusinessDate(DateTime.Now)),
            Status = QuotationStatus.Open,
            Revision = 1,
            Discountid = request.DiscountId is > 0 ? request.DiscountId : null,
            Customdiscount = request.CustomDiscount,
            Notes = request.Notes,
            Createdby = tenant.UserId,
            Createdat = DateTime.Now,
            Branchid = tenant.BranchId,
            Outletid = tenant.OutletId
        };
        _context.Quotations.Add(quote);
        await _context.SaveChangesAsync();
        foreach (var oid in orderIds)
            _context.QuotationOrders.Add(new QuotationOrder { Quotationid = quote.Quotationid, Orderid = oid, Branchid = quote.Branchid, Outletid = quote.Outletid });
        foreach (var p in parties)
            p.Status = PartyStatus.Quotation;
        _dinein.Audit(DineinEvents.QuotationCreated, tenant.BranchId, tenant.OutletId, tenant.UserId, quotationId: quote.Quotationid,
            newValue: string.Join(",", parties.Select(p => p.Partycode)), notes: $"{parties.Sum(p => p.People)} people clubbed");
        await _context.SaveChangesAsync();
        await _dinein.NotifyAsync(tenant.BranchId);
        return Ok(new { status = "Success", message = "Quotation created", data = new { quote.Quotationid } });
    }

    // Change the parties or the discount of an open quotation (revision + 1).
    [HttpPost("{id}/Update")]
    public async Task<IActionResult> Update(int id, [FromBody] QuoteRequest request)
    {
        var (tenant, quote, error) = await OpenQuoteAsync(id);
        if (error != null) return error;
        var ids = request.PartyIds?.Distinct().ToList() ?? new();
        if (ids.Count < 2)
            return Error(ClubNeedsTwo + " To bill one party alone, void this quotation.");
        var parties = await _context.Parties.Where(p => ids.Contains(p.Partyid) && p.Branchid == tenant.BranchId).ToListAsync();
        if (parties.Count != ids.Count || parties.Any(p => p.Status == PartyStatus.Closed || p.Status == PartyStatus.Billed || p.Status == PartyStatus.Held))
            return Error("Only open parties can be clubbed");

        var current = await _context.QuotationOrders.Where(q => q.Quotationid == id).ToListAsync();
        var wanted = await UnbilledOrderIdsAsync(tenant.BranchId, ids, id);
        // Orders split onto this quotation from a party that is not ticked stay on it.
        var currentOrders = await _context.Orders.Where(o => current.Select(c => c.Orderid).Contains(o.Orderid)).ToListAsync();
        var keepSplit = currentOrders.Where(o => o.Status == "submitted" && !ids.Contains(o.Partyid ?? 0) && o.Comments != null && o.Comments.StartsWith("Split")).Select(o => o.Orderid);
        var finalIds = wanted.Concat(keepSplit).Distinct().ToList();

        var removedParties = currentOrders.Where(o => !finalIds.Contains(o.Orderid)).Select(o => o.Partyid).Distinct().ToList();
        _context.QuotationOrders.RemoveRange(current.Where(c => !finalIds.Contains(c.Orderid)));
        await DetachAsync(finalIds.Where(o => current.All(c => c.Orderid != o)).ToList(), tenant.UserId);
        foreach (var oid in finalIds.Where(o => current.All(c => c.Orderid != o)))
            _context.QuotationOrders.Add(new QuotationOrder { Quotationid = id, Orderid = oid, Branchid = quote!.Branchid, Outletid = quote.Outletid });
        foreach (var p in parties)
            p.Status = PartyStatus.Quotation;
        foreach (var p in await _context.Parties.Where(p => removedParties.Contains(p.Partyid) && !ids.Contains(p.Partyid) && p.Status == PartyStatus.Quotation).ToListAsync())
            p.Status = PartyStatus.Open;

        string old = $"discount {quote!.Discountid} {quote.Customdiscount}";
        quote.Discountid = request.DiscountId is > 0 ? request.DiscountId : null;
        quote.Customdiscount = request.CustomDiscount;
        if (request.Notes != null) quote.Notes = request.Notes;
        quote.Revision++;
        quote.Updatedat = DateTime.Now;
        _dinein.Audit(DineinEvents.QuotationChanged, tenant.BranchId, tenant.OutletId, tenant.UserId, quotationId: id,
            oldValue: old, newValue: string.Join(",", parties.Select(p => p.Partycode)) + $" discount {quote.Discountid} {quote.Customdiscount}",
            notes: $"revision {quote.Revision}");
        await _context.SaveChangesAsync();
        await _dinein.NotifyAsync(tenant.BranchId);
        return Ok(new { status = "Success", message = $"Quotation updated (revision {quote.Revision})" });
    }

    // Drop the quotation: its parties go back to open (nothing is billed).
    [HttpPost("{id}/Void")]
    public async Task<IActionResult> Void(int id)
    {
        var (tenant, quote, error) = await OpenQuoteAsync(id);
        if (error != null) return error;
        var orderIds = await _context.QuotationOrders.Where(q => q.Quotationid == id).Select(q => q.Orderid).ToListAsync();
        var partyIds = await _context.Orders.Where(o => orderIds.Contains(o.Orderid)).Select(o => o.Partyid).Distinct().ToListAsync();
        quote!.Status = QuotationStatus.Void;
        quote.Updatedat = DateTime.Now;
        foreach (var p in await _context.Parties.Where(p => partyIds.Contains(p.Partyid) && p.Status == PartyStatus.Quotation).ToListAsync())
            p.Status = PartyStatus.Open;
        _dinein.Audit(DineinEvents.QuotationVoided, tenant.BranchId, tenant.OutletId, tenant.UserId, quotationId: id);
        await _context.SaveChangesAsync();
        await _dinein.NotifyAsync(tenant.BranchId);
        return Ok(new { status = "Success", message = "Quotation voided" });
    }

    [HttpGet("Open")]
    public async Task<IActionResult> OpenList()
    {
        var tenant = await _tenant.GetAsync();
        var quotes = await _context.Quotations.AsNoTracking().Where(q => q.Branchid == tenant.BranchId && q.Status == QuotationStatus.Open)
            .OrderBy(q => q.Quotationid).ToListAsync();
        var list = new List<object>();
        foreach (var q in quotes)
            list.Add(await DetailAsync(q, summaryOnly: true));
        return Ok(new { status = "Success", data = list });
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> Get(int id)
    {
        var tenant = await _tenant.GetAsync();
        var quote = await _context.Quotations.AsNoTracking().FirstOrDefaultAsync(q => q.Quotationid == id && q.Branchid == tenant.BranchId);
        if (quote == null)
            return NotFound(new { status = "Error", message = "Quotation not found" });
        return Ok(new { status = "Success", data = await DetailAsync(quote, summaryOnly: false) });
    }

    // Quotation as text, grouped by party and table: printed by the screen or shared on WhatsApp.
    [HttpGet("{id}/Text")]
    public async Task<IActionResult> Text(int id)
    {
        var tenant = await _tenant.GetAsync();
        var quote = await _context.Quotations.AsNoTracking().FirstOrDefaultAsync(q => q.Quotationid == id && q.Branchid == tenant.BranchId);
        if (quote == null)
            return NotFound(new { status = "Error", message = "Quotation not found" });
        var d = (QuoteDetail)await DetailAsync(quote, summaryOnly: false);
        string branch = await _context.Branches.AsNoTracking().Where(b => b.Branchid == tenant.BranchId).Select(b => b.Branchname).FirstOrDefaultAsync() ?? "";
        var sb = new StringBuilder();
        sb.AppendLine(branch);
        sb.AppendLine($"QUOTATION (not a bill)  Q{quote.Quotationid}-R{quote.Revision}");
        sb.AppendLine(DateTime.Now.ToString("dd/MM/yyyy hh:mm tt"));
        sb.AppendLine($"People: {d.People}   Parties: {string.Join(", ", d.Parties.Select(p => p.Partycode))}");
        sb.AppendLine(new string('-', 32));
        foreach (var group in d.Lines.GroupBy(l => (l.Partycode, l.Tablename)))
        {
            sb.AppendLine($"{group.Key.Partycode}  {group.Key.Tablename}");
            foreach (var l in group)
                sb.AppendLine($"  {l.Name} x{l.Qty}  {l.Amount:0.00}" + (l.Seatname != "All" ? $"  ({l.Seatname})" : ""));
        }
        sb.AppendLine(new string('-', 32));
        if (d.Totals is BillCalcResult t)
        {
            sb.AppendLine($"Sub total : {t.SubTotal:0.00}");
            if (t.Tax != 0) sb.AppendLine($"Tax       : {t.Tax:0.00}" + (t.TaxInclusive ? " (incl.)" : ""));
            if (t.Discount != 0) sb.AppendLine($"Discount  : -{t.Discount:0.00}");
            if (t.ExtraAmount != 0) sb.AppendLine($"Charges   : {t.ExtraAmount:0.00}");
            sb.AppendLine($"TOTAL     : {t.Total:0.00}");
        }
        return Ok(new { status = "Success", data = sb.ToString() });
    }

    public class SplitLine
    {
        public int OrderDetailId { get; set; }
        // 0 / more than ordered = the whole line.
        public int Qty { get; set; }
    }

    public class SplitRequest
    {
        // Split by item: the lines (and quantities) to move.
        public List<SplitLine> Lines { get; set; } = new();
        // Split by seat: every line tagged to these seats moves.
        public List<int> SeatIds { get; set; } = new();
        // The quotation the items go to; 0 = a new quotation.
        public int TargetQuotationId { get; set; }
    }

    // Split by seat / by item: the chosen lines leave this quotation for another one (or a new one).
    // They move into a new order of their own party, so every bill still adds up whole orders.
    [HttpPost("{id}/Split")]
    public async Task<IActionResult> Split(int id, [FromBody] SplitRequest request)
    {
        var (tenant, quote, error) = await OpenQuoteAsync(id);
        if (error != null) return error;
        var orderIds = await _context.QuotationOrders.Where(q => q.Quotationid == id).Select(q => q.Orderid).ToListAsync();
        var lines = await _context.Orderdetails.Include(d => d.Order)
            .Where(d => orderIds.Contains(d.Orderid) && d.Order.Status == "submitted").ToListAsync();

        var moves = new List<(Orderdetail Line, int Qty)>();
        foreach (var l in request.Lines ?? new())
        {
            var line = lines.FirstOrDefault(x => x.Orderdetailid == l.OrderDetailId);
            if (line == null)
                return Error("An item is not on this quotation");
            moves.Add((line, l.Qty <= 0 || l.Qty > line.Qty ? line.Qty : l.Qty));
        }
        foreach (var seatId in request.SeatIds ?? new())
            foreach (var line in lines.Where(x => x.Seatid == seatId && moves.All(m => m.Line != x)))
                moves.Add((line, line.Qty));
        if (moves.Count == 0)
            return Error("Choose the seats or items to split off");
        if (moves.Sum(m => m.Qty) >= lines.Sum(l => l.Qty))
            return Error("That is every item of the quotation. Club the parties differently instead.");

        Quotation? target = null;
        if (request.TargetQuotationId > 0)
        {
            target = await _context.Quotations.FirstOrDefaultAsync(q => q.Quotationid == request.TargetQuotationId && q.Branchid == tenant.BranchId && q.Status == QuotationStatus.Open);
            if (target == null || target.Quotationid == id)
                return Error("Choose another open quotation");
        }
        else
        {
            target = new Quotation
            {
                Bizdate = quote!.Bizdate, Status = QuotationStatus.Open, Revision = 1, Createdby = tenant.UserId, Createdat = DateTime.Now,
                Branchid = quote.Branchid, Outletid = quote.Outletid, Notes = $"Split from Q{quote.Quotationid}"
            };
            _context.Quotations.Add(target);
            await _context.SaveChangesAsync();
        }

        // One new order per source party, so each moved item still belongs to its own party.
        var notes = new List<string>();
        foreach (var byParty in moves.GroupBy(m => m.Line.Order.Partyid))
        {
            var party = await _context.Parties.FirstAsync(p => p.Partyid == byParty.Key);
            var order = await _dinein.MoveLinesAsync(byParty.ToList(), party, byParty.First().Line.Order.Tableid ?? 0, tenant.UserId, $"Split from Q{id} to Q{target.Quotationid}");
            await _context.SaveChangesAsync();
            _context.QuotationOrders.Add(new QuotationOrder { Quotationid = target.Quotationid, Orderid = order.Orderid, Branchid = target.Branchid, Outletid = target.Outletid });
            notes.AddRange(byParty.Select(m => $"{m.Line.Itemid} x{m.Qty}"));
        }
        // Orders emptied by the move leave the quotation.
        var emptied = await _context.Orders.Where(o => orderIds.Contains(o.Orderid) && o.Status == "cancelled").Select(o => o.Orderid).ToListAsync();
        _context.QuotationOrders.RemoveRange(await _context.QuotationOrders.Where(q => q.Quotationid == id && emptied.Contains(q.Orderid)).ToListAsync());

        quote!.Revision++;
        quote.Updatedat = DateTime.Now;
        if (request.TargetQuotationId > 0) { target.Revision++; target.Updatedat = DateTime.Now; }
        _dinein.Audit(DineinEvents.Split, tenant.BranchId, tenant.OutletId, tenant.UserId, quotationId: id,
            oldValue: $"Q{id}", newValue: $"Q{target.Quotationid}",
            notes: (request.SeatIds?.Count > 0 ? "by seat; " : "by item; ") + string.Join(", ", notes));
        await _context.SaveChangesAsync();
        await _dinein.NotifyAsync(tenant.BranchId);
        return Ok(new { status = "Success", message = $"Moved to quotation Q{target.Quotationid}", data = new { target.Quotationid } });
    }

    // ---------------------------------------------------------------- helpers

    // Unbilled (submitted) orders of the parties that are not on another open quotation.
    private async Task<List<int>> UnbilledOrderIdsAsync(int branchId, List<int> partyIds, int? exceptQuote)
    {
        var nullable = partyIds.Select(i => (int?)i).ToList();
        return await _context.Orders
            .Where(o => o.Branchid == branchId && nullable.Contains(o.Partyid) && o.Status == "submitted")
            .Where(o => exceptQuote == null || !_context.QuotationOrders.Any(q => q.Orderid == o.Orderid && q.Quotationid != exceptQuote
                        && _context.Quotations.Any(x => x.Quotationid == q.Quotationid && x.Status == QuotationStatus.Open)))
            .Select(o => o.Orderid).ToListAsync();
    }

    // Takes the orders off other open quotations (each loses a revision of its content). No save.
    private async Task DetachAsync(List<int> orderIds, int userId)
    {
        if (orderIds.Count == 0)
            return;
        var links = await _context.QuotationOrders.Where(q => orderIds.Contains(q.Orderid))
            .Join(_context.Quotations.Where(x => x.Status == QuotationStatus.Open), q => q.Quotationid, x => x.Quotationid, (q, x) => q).ToListAsync();
        _context.QuotationOrders.RemoveRange(links);
        foreach (var qid in links.Select(l => l.Quotationid).Distinct())
        {
            var q = await _context.Quotations.FirstAsync(x => x.Quotationid == qid);
            bool left = await _context.QuotationOrders.AnyAsync(x => x.Quotationid == qid && !orderIds.Contains(x.Orderid));
            if (!left) q.Status = QuotationStatus.Void;
            q.Revision++;
            q.Updatedat = DateTime.Now;
            _dinein.Audit(left ? DineinEvents.QuotationChanged : DineinEvents.QuotationVoided, q.Branchid, q.Outletid, userId, quotationId: qid,
                notes: "Parties moved to another quotation");
        }
    }

    private async Task<(TenantInfo Tenant, Quotation? Quote, IActionResult? Error)> OpenQuoteAsync(int id)
    {
        var tenant = await _tenant.GetAsync();
        var quote = await _context.Quotations.FirstOrDefaultAsync(q => q.Quotationid == id && q.Branchid == tenant.BranchId);
        if (quote == null)
            return (tenant, null, NotFound(new { status = "Error", message = "Quotation not found" }));
        if (quote.Status != QuotationStatus.Open)
            return (tenant, quote, Error("This quotation is already " + quote.Status));
        return (tenant, quote, null);
    }

    public record QuoteParty(int Partyid, string Partycode, string? Colour, int People, string? Captainname, string Tables, string Seats, string? Phone, string? Customername);
    public record QuoteLine(int Orderdetailid, int Orderid, int? Partyid, string Partycode, string? Tablename, int? Seatid, string Seatname,
        int Itemid, string Name, int Qty, decimal Price, decimal Amount, string? Note);

    public class QuoteDetail
    {
        public int Quotationid { get; set; }
        public int Revision { get; set; }
        public string Status { get; set; } = "";
        public int? Discountid { get; set; }
        public decimal? Customdiscount { get; set; }
        public string? Notes { get; set; }
        public DateTime Createdat { get; set; }
        public int People { get; set; }
        public List<QuoteParty> Parties { get; set; } = new();
        public List<QuoteLine> Lines { get; set; } = new();
        public object? Totals { get; set; }
        public object? TotalsResponse { get; set; }
    }

    private async Task<object> DetailAsync(Quotation quote, bool summaryOnly)
    {
        var orderIds = await _context.QuotationOrders.AsNoTracking().Where(q => q.Quotationid == quote.Quotationid).Select(q => q.Orderid).ToListAsync();
        var orders = await _context.Orders.AsNoTracking().Where(o => orderIds.Contains(o.Orderid) && o.Status != "cancelled").ToListAsync();
        var activeIds = orders.Where(o => DineinService.OpenOrderStatuses.Contains(o.Status) || quote.Status != QuotationStatus.Open).Select(o => o.Orderid).ToList();
        var partyIds = orders.Where(o => o.Partyid != null).Select(o => o.Partyid!.Value).Distinct().ToList();
        var parties = await _context.Parties.AsNoTracking().Where(p => partyIds.Contains(p.Partyid)).ToListAsync();
        var captainIds = parties.Where(p => p.Captainid != null).Select(p => p.Captainid!.Value).ToList();
        var captainNames = await _context.Users.AsNoTracking().Where(u => captainIds.Contains(u.Userid)).ToDictionaryAsync(u => u.Userid, u => u.Username);
        var seatRows = await _context.PartySeats.AsNoTracking().Where(ps => partyIds.Contains(ps.Partyid) && ps.Totime == null)
            .Join(_context.Seats, ps => ps.Seatid, s => s.Seatid, (ps, s) => new { ps.Partyid, s.Seatname, s.Tableid, s.Seatno }).ToListAsync();
        var tableIds = seatRows.Select(s => s.Tableid).Concat(orders.Where(o => o.Tableid != null).Select(o => o.Tableid!.Value)).Distinct().ToList();
        var tableNames = await _context.Tables.AsNoTracking().Where(t => tableIds.Contains(t.Tableid)).ToDictionaryAsync(t => t.Tableid, t => t.Tablename);

        var calc = activeIds.Count == 0 ? null
            : await _calc.CalculateForOrdersAsync(quote.Branchid.GetValueOrDefault(), activeIds, quote.Discountid, (double?)quote.Customdiscount);

        var detail = new QuoteDetail
        {
            Quotationid = quote.Quotationid,
            Revision = quote.Revision,
            Status = quote.Status,
            Discountid = quote.Discountid,
            Customdiscount = quote.Customdiscount,
            Notes = quote.Notes,
            Createdat = quote.Createdat,
            People = parties.Sum(p => p.People),
            Parties = parties.OrderBy(p => p.Partyid).Select(p =>
            {
                var ps = seatRows.Where(s => s.Partyid == p.Partyid).OrderBy(s => s.Tableid).ThenBy(s => s.Seatno).ToList();
                return new QuoteParty(p.Partyid, p.Partycode, p.Colour, p.People, p.Captainid is int c ? captainNames.GetValueOrDefault(c) : null,
                    string.Join(", ", ps.Select(s => s.Tableid).Distinct().Select(t => tableNames.GetValueOrDefault(t) ?? "")),
                    string.Join(",", ps.Select(s => s.Seatname)), p.Phone, p.Customername);
            }).ToList(),
            Totals = calc,
            TotalsResponse = calc?.ToResponse()
        };
        if (!summaryOnly)
        {
            var lines = await _context.Orderdetails.AsNoTracking().Where(d => activeIds.Contains(d.Orderid)).OrderBy(d => d.Orderdetailid).ToListAsync();
            var itemIds = lines.Select(l => l.Itemid).Distinct().ToList();
            var items = await _context.Items.AsNoTracking().Where(i => itemIds.Contains(i.Itemid)).ToDictionaryAsync(i => i.Itemid, i => i.Itemname);
            var seatIds = lines.Where(l => l.Seatid != null).Select(l => l.Seatid!.Value).Distinct().ToList();
            var seatNames = await _context.Seats.AsNoTracking().Where(s => seatIds.Contains(s.Seatid)).ToDictionaryAsync(s => s.Seatid, s => s.Seatname);
            var byOrder = orders.ToDictionary(o => o.Orderid);
            detail.Lines = lines.Select(l =>
            {
                var o = byOrder[l.Orderid];
                var p = parties.FirstOrDefault(x => x.Partyid == o.Partyid);
                return new QuoteLine(l.Orderdetailid, l.Orderid, o.Partyid, p?.Partycode ?? "-", o.Tableid is int t ? tableNames.GetValueOrDefault(t) : null,
                    l.Seatid, l.Seatid is int sid ? seatNames.GetValueOrDefault(sid) ?? "?" : "All", l.Itemid, items.GetValueOrDefault(l.Itemid) ?? "Item",
                    l.Qty, l.Price, l.Sumofprice ?? l.Qty * l.Price, l.Note);
            }).OrderBy(l => l.Partycode).ThenBy(l => l.Tablename).ThenBy(l => l.Seatname).ToList();
        }
        return detail;
    }
}
