using System.Drawing;
using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Service;

// Result of printing one kitchen's part of a KOT. KitchenId null = items without an (active) kitchen,
// printed on PrinterSettings:KitchenPrinter. Pending = still printing in the background when the
// request answered (not a failure; a later failure is only logged).
public record KotPrintResult(int? KitchenId, string Kitchen, string? Printer, int Items, bool Ok, string? Error, bool Pending = false);

// Kitchen order tickets: an order's items are grouped by the kitchen that prepares them and each
// group prints on that kitchen's printer. One kitchen's printer failing never stops the others.
// Printing goes through PrintQueue, so a slow or stuck printer never holds up the request.
public class KotPrintService
{
    public const string DefaultKitchenName = "Kitchen";

    private readonly HotelContext _context;
    private readonly IConfiguration _configuration;
    private readonly PrintQueue _queue;

    public KotPrintService(HotelContext context, IConfiguration configuration, PrintQueue queue)
    {
        _context = context;
        _configuration = configuration;
        _queue = queue;
    }

    private string? DefaultPrinter => _configuration["PrinterSettings:KitchenPrinter"];

    // kitchenFilter: null = every kitchen of the order, 0 = only the items without a kitchen, n = only kitchen n.
    public async Task<List<KotPrintResult>> PrintOrderAsync(int orderId, int? kitchenFilter = null)
    {
        var (tickets, jobs) = await QueueOrderAsync(orderId, kitchenFilter);
        var results = new List<KotPrintResult>();
        var outcomes = await _queue.WaitAsync(jobs);
        for (int i = 0; i < tickets.Count; i++)
        {
            var t = tickets[i];
            string? outcome = outcomes[i];
            results.Add(outcome == ""
                ? new KotPrintResult(t.KitchenId, t.Kitchen, t.Printer, t.Items, true, null, Pending: true)
                : new KotPrintResult(t.KitchenId, t.Kitchen, t.Printer, t.Items, outcome == null, outcome));
        }
        return results;
    }

    // Loads the order and queues one ticket per kitchen; does not wait. Each job's result: null = printed, else the error.
    public async Task<(List<(int? KitchenId, string Kitchen, string? Printer, int Items)> Tickets, List<Task<string?>> Jobs)> QueueOrderAsync(int orderId, int? kitchenFilter = null)
    {
        var tickets = new List<(int? KitchenId, string Kitchen, string? Printer, int Items)>();
        var jobs = new List<Task<string?>>();
        var order = await _context.Orders.AsNoTracking().Include(o => o.Orderdetails).FirstOrDefaultAsync(o => o.Orderid == orderId);
        if (order == null || order.Orderdetails.Count == 0)
            return (tickets, jobs);

        string waiterName = await _context.Users.Where(u => u.Userid == order.Waiterid).Select(u => u.Username).FirstOrDefaultAsync() ?? "NA";
        string orderType = await _context.Ordertypes.Where(o => o.Ordertypeid == order.Ordertypeid).Select(o => o.Ordertypename).FirstOrDefaultAsync() ?? "";
        string tableName = order.Tableid > 0
            ? await _context.Tables.Where(t => t.Tableid == order.Tableid).Select(t => t.Tablename).FirstOrDefaultAsync() ?? $"Table {order.Tableid}"
            : "";
        var party = await PartyInfoAsync(order);

        var itemIds = order.Orderdetails.Select(d => d.Itemid).Distinct().ToList();
        var items = (await _context.Items.AsNoTracking().Where(i => itemIds.Contains(i.Itemid))
                .Select(i => new { i.Itemid, i.Itemname, i.Kitchenid })
                .ToListAsync())
            .ToDictionary(i => i.Itemid);
        var kitchenIds = items.Values.Where(i => i.Kitchenid != null).Select(i => i.Kitchenid!.Value).Distinct().ToList();
        // Inactive kitchens fall back to the default kitchen printer.
        var kitchens = (await _context.Kitchens.AsNoTracking().Where(k => kitchenIds.Contains(k.Kitchenid) && k.Status).ToListAsync())
            .ToDictionary(k => k.Kitchenid);

        var groups = order.Orderdetails
            .GroupBy(d => items.TryGetValue(d.Itemid, out var item) && item.Kitchenid is int kid && kitchens.ContainsKey(kid) ? kid : (int?)null)
            .OrderBy(g => g.Key == null).ThenBy(g => g.Key);

        foreach (var group in groups)
        {
            if (kitchenFilter != null && (group.Key ?? 0) != kitchenFilter)
                continue;

            var kitchen = group.Key is int id ? kitchens[id] : null;
            string kitchenName = kitchen?.Kitchenname ?? DefaultKitchenName;
            string? printer = kitchen?.Printername ?? DefaultPrinter;
            var lines = group.Select(d => new KotLine(d.Qty, items.TryGetValue(d.Itemid, out var it) ? it.Itemname ?? "Unknown" : "Unknown",
                party?.SeatLabel(d.Seatid), d.Note)).ToList();

            tickets.Add((group.Key, kitchenName, printer, lines.Count));
            jobs.Add(_queue.Enqueue(printer, g => DrawTicket(g, order, kitchenName, orderType, tableName, waiterName, lines, party, false)));
        }
        return (tickets, jobs);
    }

    // Party, its tables and seats for the ticket header, and seat names for the lines.
    private sealed class KotParty
    {
        public string Code { get; init; } = "";
        public string Tables { get; init; } = "";
        public Dictionary<int, string> SeatNames { get; init; } = new();
        public List<string> OpenSeats { get; init; } = new();

        // null seat = All seats of the party.
        public string SeatLabel(int? seatId) =>
            seatId is int id && SeatNames.TryGetValue(id, out var n) ? n : OpenSeats.Count > 0 ? string.Join(",", OpenSeats) : "All";
    }

    private record KotLine(int Qty, string Name, string? Seats, string? Note);

    private async Task<KotParty?> PartyInfoAsync(Order order)
    {
        if (order.Partyid == null)
            return null;
        var party = await _context.Parties.AsNoTracking().FirstOrDefaultAsync(p => p.Partyid == order.Partyid);
        if (party == null)
            return null;
        // Every seat the party ever used (a seat moved since still prints its name).
        var seats = await _context.PartySeats.AsNoTracking().Where(ps => ps.Partyid == party.Partyid)
            .Join(_context.Seats, ps => ps.Seatid, s => s.Seatid, (ps, s) => new { s.Seatid, s.Seatname, s.Seatno, s.Tableid, ps.Totime })
            .ToListAsync();
        var lineSeatIds = await _context.Orderdetails.IgnoreQueryFilters().AsNoTracking()
            .Where(d => d.Orderid == order.Orderid && d.Seatid != null).Select(d => d.Seatid!.Value).Distinct().ToListAsync();
        var extra = await _context.Seats.AsNoTracking().Where(s => lineSeatIds.Contains(s.Seatid)).ToDictionaryAsync(s => s.Seatid, s => s.Seatname);
        var open = seats.Where(s => s.Totime == null).OrderBy(s => s.Tableid).ThenBy(s => s.Seatno).ToList();
        var tableIds = open.Select(s => s.Tableid).Distinct().ToList();
        var tableNames = await _context.Tables.AsNoTracking().Where(t => tableIds.Contains(t.Tableid)).Select(t => t.Tablename).ToListAsync();
        var names = seats.GroupBy(s => s.Seatid).ToDictionary(g => g.Key, g => g.First().Seatname);
        foreach (var kv in extra)
            names.TryAdd(kv.Key, kv.Value);
        return new KotParty
        {
            Code = party.Partycode,
            Tables = string.Join(", ", tableNames),
            SeatNames = names,
            OpenSeats = open.Select(s => s.Seatname).ToList()
        };
    }

    // Lines of the order whose kitchen ticket printed: they count as "KOT sent" from now on
    // (a later cancel needs the manager's PIN and prints a CANCEL KOT).
    public async Task MarkSentAsync(int orderId, IReadOnlyCollection<int?> printedKitchens)
    {
        if (printedKitchens.Count == 0)
            return;
        var lines = await _context.Orderdetails.Where(d => d.Orderid == orderId && d.Kotsentat == null).ToListAsync();
        if (lines.Count == 0)
            return;
        var itemIds = lines.Select(d => d.Itemid).Distinct().ToList();
        var activeKitchens = await _context.Kitchens.AsNoTracking().Where(k => k.Status).Select(k => k.Kitchenid).ToListAsync();
        var kitchenOf = await _context.Items.AsNoTracking().Where(i => itemIds.Contains(i.Itemid))
            .ToDictionaryAsync(i => i.Itemid, i => i.Kitchenid is int k && activeKitchens.Contains(k) ? (int?)k : null);
        var now = DateTime.Now;
        foreach (var line in lines.Where(l => printedKitchens.Contains(kitchenOf.GetValueOrDefault(l.Itemid))))
            line.Kotsentat = now;
        await _context.SaveChangesAsync();
    }

    // CANCEL KOT to each kitchen whose items were cancelled after their KOT printed.
    // Returns the queued jobs (null = printed, else the error).
    public async Task<List<Task<string?>>> QueueCancelAsync(IReadOnlyCollection<int> cancelledLineIds, string? cancelledBy, string? approvedBy)
    {
        var jobs = new List<Task<string?>>();
        var lines = await _context.Orderdetails.IgnoreQueryFilters().AsNoTracking()
            .Where(d => cancelledLineIds.Contains(d.Orderdetailid) && d.Cancelledat != null)
            .ToListAsync();
        foreach (var byOrder in lines.GroupBy(d => d.Orderid))
        {
            var order = await _context.Orders.AsNoTracking().FirstOrDefaultAsync(o => o.Orderid == byOrder.Key);
            if (order == null)
                continue;
            string waiterName = await _context.Users.Where(u => u.Userid == order.Waiterid).Select(u => u.Username).FirstOrDefaultAsync() ?? "NA";
            string orderType = await _context.Ordertypes.Where(o => o.Ordertypeid == order.Ordertypeid).Select(o => o.Ordertypename).FirstOrDefaultAsync() ?? "";
            string tableName = order.Tableid > 0
                ? await _context.Tables.Where(t => t.Tableid == order.Tableid).Select(t => t.Tablename).FirstOrDefaultAsync() ?? $"Table {order.Tableid}"
                : "";
            var party = await PartyInfoAsync(order);
            var itemIds = byOrder.Select(d => d.Itemid).Distinct().ToList();
            var items = (await _context.Items.AsNoTracking().Where(i => itemIds.Contains(i.Itemid))
                .Select(i => new { i.Itemid, i.Itemname, i.Kitchenid }).ToListAsync()).ToDictionary(i => i.Itemid);
            var kitchenIds = items.Values.Where(i => i.Kitchenid != null).Select(i => i.Kitchenid!.Value).Distinct().ToList();
            var kitchens = (await _context.Kitchens.AsNoTracking().Where(k => kitchenIds.Contains(k.Kitchenid) && k.Status).ToListAsync())
                .ToDictionary(k => k.Kitchenid);
            var reasons = await _context.CancelReasons.AsNoTracking().ToDictionaryAsync(r => r.Cancelreasonid, r => r.Reasonname);

            foreach (var group in byOrder.GroupBy(d => items.TryGetValue(d.Itemid, out var item) && item.Kitchenid is int kid && kitchens.ContainsKey(kid) ? kid : (int?)null))
            {
                var kitchen = group.Key is int id ? kitchens[id] : null;
                string kitchenName = kitchen?.Kitchenname ?? DefaultKitchenName;
                string? printer = kitchen?.Printername ?? DefaultPrinter;
                var kotLines = group.Select(d => new KotLine(d.Qty, items.TryGetValue(d.Itemid, out var it) ? it.Itemname ?? "Unknown" : "Unknown",
                    party?.SeatLabel(d.Seatid),
                    (d.Cancelreasonid is int r && reasons.TryGetValue(r, out var rn) ? rn : "") + (string.IsNullOrWhiteSpace(d.Cancelnote) ? "" : " " + d.Cancelnote))).ToList();
                string footer = $"Cancelled by {cancelledBy ?? "-"}" + (string.IsNullOrEmpty(approvedBy) ? "" : $", approved by {approvedBy}");
                jobs.Add(_queue.Enqueue(printer, g => DrawTicket(g, order, kitchenName, orderType, tableName, waiterName, kotLines, party, true, footer)));
            }
        }
        return jobs;
    }

    // One line per failed kitchen, for the captain's message.
    public static string Describe(IEnumerable<KotPrintResult> failed) =>
        string.Join("; ", failed.Select(r => $"{r.Kitchen}: {r.Error}"));

    // Returns null when the test ticket was printed (or is still printing), else the error.
    public async Task<string?> PrintTestAsync(Kitchen kitchen)
    {
        var job = _queue.Enqueue(kitchen.Printername, g =>
        {
            var font = new Font("Courier New", 10f, FontStyle.Bold);
            g.DrawString("TEST PRINT", font, Brushes.Black, 10f, 10f);
            g.DrawString("Kitchen : " + kitchen.Kitchenname, font, Brushes.Black, 10f, 30f);
            g.DrawString(DateTime.Now.ToString("dd/MM/yyyy hh:mm tt"), font, Brushes.Black, 10f, 50f);
        });
        string? outcome = (await _queue.WaitAsync(new[] { job }))[0];
        return string.IsNullOrEmpty(outcome) ? null : outcome;
    }

    private static void DrawTicket(Graphics g, Order order, string kitchenName, string orderType, string tableName, string waiterName,
        List<KotLine> lines, KotParty? party, bool cancel, string? footer = null)
    {
        float y = 10f, x = 10f, width = 263f;
        Font headerFont = new("Courier New", 12f, FontStyle.Bold);
        Font boldFont = new("Courier New", 10f, FontStyle.Bold);
        Font normalFont = new("Courier New", 9f, FontStyle.Regular);
        StringFormat centerFormat = new() { Alignment = StringAlignment.Center };
        string separator = new('-', 37);

        g.DrawString(cancel ? "*** CANCEL KOT ***" : "KITCHEN ORDER TICKET", headerFont, Brushes.Black, new RectangleF(x, y, width, 20f), centerFormat);
        y += 25f;
        g.DrawString(kitchenName.ToUpperInvariant(), headerFont, Brushes.Black, new RectangleF(x, y, width, 20f), centerFormat);
        y += 25f;
        g.DrawString($"KOT No : {order.Orderid}", boldFont, Brushes.Black, x, y); y += 15f;
        g.DrawString("Order No : " + order.Ordernumber, normalFont, Brushes.Black, x, y); y += 15f;
        g.DrawString("Type : " + orderType, normalFont, Brushes.Black, x, y); y += 15f;
        if (party != null)
        {
            g.DrawString($"Party : {party.Code}   Table : {(party.Tables.Length > 0 ? party.Tables : tableName)}", boldFont, Brushes.Black, x, y); y += 15f;
            if (party.OpenSeats.Count > 0)
            {
                string seats = "Seats : " + string.Join(",", party.OpenSeats);
                SizeF seatSize = g.MeasureString(seats, normalFont, (int)width);
                g.DrawString(seats, normalFont, Brushes.Black, new RectangleF(x, y, width, seatSize.Height));
                y += seatSize.Height + 2f;
            }
        }
        else if (order.Tableid > 0) { g.DrawString($"Table : {tableName}", normalFont, Brushes.Black, x, y); y += 15f; }
        if (!string.IsNullOrEmpty(order.Guestlabel)) { g.DrawString("Guest : " + order.Guestlabel, normalFont, Brushes.Black, x, y); y += 15f; }

        g.DrawString("Waiter : " + waiterName, normalFont, Brushes.Black, x, y); y += 15f;
        g.DrawString($"Time : {order.Timedate:dd/MM/yyyy hh:mm tt}", normalFont, Brushes.Black, x, y); y += 15f;
        g.DrawString(separator, normalFont, Brushes.Black, x, y); y += 15f;

        foreach (var line in lines)
        {
            string text = (party != null && line.Seats != null ? line.Seats + "  " : "") + $"{line.Name} x{line.Qty}";
            if (cancel)
                text = "CANCEL " + text;
            SizeF size = g.MeasureString(text, boldFont, (int)width);
            g.DrawString(text, boldFont, Brushes.Black, new RectangleF(x, y, width, size.Height));
            y += size.Height + 2f;
            if (!string.IsNullOrWhiteSpace(line.Note))
            {
                string note = (cancel ? "  Reason: " : "  - ") + line.Note!.Trim();
                SizeF noteSize = g.MeasureString(note, normalFont, (int)width);
                g.DrawString(note, normalFont, Brushes.Black, new RectangleF(x, y, width, noteSize.Height));
                y += noteSize.Height + 2f;
            }
            y += 4f;
        }

        g.DrawString(separator, normalFont, Brushes.Black, x, y); y += 15f;
        if (!string.IsNullOrWhiteSpace(order.Comments))
        {
            g.DrawString("Notes:", boldFont, Brushes.Black, x, y); y += 15f;
            SizeF size = g.MeasureString(order.Comments, normalFont, (int)width);
            g.DrawString(order.Comments, normalFont, Brushes.Black, new RectangleF(x, y, width, size.Height));
            y += size.Height + 10f;
        }
        if (!string.IsNullOrEmpty(footer))
        {
            g.DrawString(footer, normalFont, Brushes.Black, new RectangleF(x, y, width, 30f));
            y += 30f;
        }
        g.DrawString(cancel ? "*** END OF CANCEL KOT ***" : "*** END OF KOT ***", boldFont, Brushes.Black, new RectangleF(x, y, width, 20f), centerFormat);
    }
}
