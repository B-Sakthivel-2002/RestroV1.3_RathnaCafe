using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Service;

// Seats the waitlist gives a token (seat flow, SeatOrderingSettings:Enabled).
public record SeatPlan(List<Seat> Seats, List<Table> Tables)
{
    // "Table 3: 3C 3D" or "Table 1: 1C 1D, Table 2: 2A" - shown to staff and sent to the customer.
    public string Names => string.Join(", ", Tables.Select(t =>
        $"{t.Tablename}: {string.Join(" ", Seats.Where(s => s.Tableid == t.Tableid).OrderBy(s => s.Seatno).Select(s => s.Seatname))}"));

    public string TableNames => string.Join(" + ", Tables.Select(t => t.Tablename));
}

// The seat-wise waitlist. A called token holds its seats as a party with status "held" (code = the
// token code), so the seat's unique index stops a walk-in party and a token from getting the same seat.
// Seating the token turns the hold into an open party (next P code). Cancel / no-show ends the hold.
//
// Seat choice for a token of N guests, in this order:
//   1. one empty table with at least N seats (the smallest such table);
//   2. 2 or 3 empty tables of one floor (fewest spare seats) - AutoCombineTables;
//   3. N free seats at one table another party already uses (the fewest seats left over);
//   4. free seats across tables of one floor, empty tables first - AutoCombineTables.
// Tables with an open order from before parties ("old orders") and blocked tables are never used.
public partial class SeatingService
{
    // Seat flow on: the waitlist works with seats instead of whole tables.
    public bool SeatMode => _dinein.Settings.Enabled;

    private sealed record SeatTable(Table Table, List<Seat> All, List<Seat> Free)
    {
        public bool Empty => Free.Count == All.Count;
    }

    // Tables of the branch that can take a token, with their active and free seats.
    // ownPartyId: the token's own hold, whose seats count as free (so it can be moved).
    private async Task<List<SeatTable>> SeatTablesAsync(int branchId, int? ownPartyId)
    {
        var tables = await _context.Tables
            .Where(t => t.Branchid == branchId && t.Status == true && t.Tablestate != TableStates.Blocked)
            .OrderBy(t => t.Floorid).ThenBy(t => t.Tableid)
            .ToListAsync();
        var tableIds = tables.Select(t => t.Tableid).ToList();
        var seats = await _context.Seats.Where(s => tableIds.Contains(s.Tableid) && s.Active)
            .OrderBy(s => s.Seatno).ToListAsync();
        var seatIds = seats.Select(s => s.Seatid).ToList();
        var links = await _context.PartySeats
            .Where(p => seatIds.Contains(p.Seatid) && p.Totime == null)
            .Select(p => new { p.Seatid, p.Partyid }).ToListAsync();
        var taken = links.Where(l => l.Partyid != ownPartyId).Select(l => l.Seatid).ToHashSet();
        var anyTaken = links.Select(l => l.Seatid).ToHashSet();
        var nullableIds = tableIds.Select(i => (int?)i).ToList();
        var legacy = (await _context.Orders
                .Where(o => o.Partyid == null && nullableIds.Contains(o.Tableid) && OpenOrderStatuses.Contains(o.Status))
                .Select(o => o.Tableid!.Value).Distinct().ToListAsync())
            .ToHashSet();

        return tables.Where(t => !legacy.Contains(t.Tableid))
            // Reserved with no party / hold on it = reserved by hand for someone: not given to tokens.
            .Where(t => t.Tablestate != TableStates.Reserved || seats.Any(s => s.Tableid == t.Tableid && anyTaken.Contains(s.Seatid)))
            .Select(t =>
            {
                var all = seats.Where(s => s.Tableid == t.Tableid).ToList();
                return new SeatTable(t, all, all.Where(s => !taken.Contains(s.Seatid)).ToList());
            })
            .Where(st => st.All.Count > 0)
            .ToList();
    }

    // The system's seats for a party of this size; null when the free seats cannot take it.
    public async Task<SeatPlan?> FindBestSeatsAsync(int branchId, int guests, int? ownPartyId = null)
    {
        if (guests < 1)
            return null;
        var tables = await SeatTablesAsync(branchId, ownPartyId);

        // 1. one empty table
        var single = tables.Where(t => t.Empty && t.All.Count >= guests)
            .OrderBy(t => t.All.Count).ThenBy(t => t.Table.Tablename).FirstOrDefault();
        if (single != null)
            return Plan(new[] { single }, guests);

        // 2. empty tables of one floor together
        if (_settings.AutoCombineTables)
        {
            foreach (int size in new[] { 2, 3 })
            {
                List<SeatTable>? best = null;
                int bestSpare = int.MaxValue;
                foreach (var floor in tables.Where(t => t.Empty).GroupBy(t => t.Table.Floorid))
                {
                    var candidates = floor.OrderByDescending(t => t.All.Count).ThenBy(t => t.Table.Tablename).Take(25).ToList();
                    foreach (var set in Combinations(candidates, size))
                    {
                        int spare = set.Sum(t => t.All.Count) - guests;
                        if (spare >= 0 && spare < bestSpare)
                        {
                            best = set;
                            bestSpare = spare;
                        }
                    }
                }
                if (best != null)
                    return Plan(best, guests);
            }
        }

        // 3. free seats at a table another party uses
        var shared = tables.Where(t => !t.Empty && t.Free.Count >= guests)
            .OrderBy(t => t.Free.Count).ThenBy(t => t.Table.Tablename).FirstOrDefault();
        if (shared != null)
            return Plan(new[] { shared }, guests);

        // 4. free seats across tables of one floor (fewest tables), empty tables first
        if (_settings.AutoCombineTables)
        {
            List<SeatTable>? best = null;
            foreach (var floor in tables.Where(t => t.Free.Count > 0).GroupBy(t => t.Table.Floorid))
            {
                var pick = new List<SeatTable>();
                int got = 0;
                foreach (var t in floor.OrderByDescending(t => t.Empty).ThenByDescending(t => t.Free.Count).ThenBy(t => t.Table.Tablename))
                {
                    pick.Add(t);
                    got += t.Free.Count;
                    if (got >= guests)
                        break;
                }
                if (got >= guests && (best == null || pick.Count < best.Count))
                    best = pick;
            }
            if (best != null)
                return Plan(best, guests);
        }
        return null;
    }

    // The first free seats of the tables, in order, until the party is seated.
    private static SeatPlan Plan(IEnumerable<SeatTable> tables, int guests)
    {
        var seats = new List<Seat>();
        var used = new List<Table>();
        foreach (var t in tables)
        {
            if (seats.Count >= guests)
                break;
            var take = t.Free.Take(guests - seats.Count).ToList();
            if (take.Count == 0)
                continue;
            seats.AddRange(take);
            used.Add(t.Table);
        }
        return new SeatPlan(seats, used);
    }

    // The captain's choice: exact seats, or the first free seats of the chosen tables.
    // Returns an error message when they cannot take the token.
    public async Task<(SeatPlan? plan, string? error)> ChosenSeatsAsync(WaitlistToken token, List<int>? seatIds, List<int>? tableIds)
    {
        int branchId = token.Branchid!.Value;
        var own = await HeldPartyAsync(token.Tokenid);
        var tables = await SeatTablesAsync(branchId, own?.Partyid);
        var free = tables.SelectMany(t => t.Free).ToDictionary(s => s.Seatid);

        if (seatIds is { Count: > 0 })
        {
            var ids = seatIds.Distinct().ToList();
            var known = await _context.Seats.Where(s => ids.Contains(s.Seatid) && s.Branchid == branchId).ToListAsync();
            if (known.Count != ids.Count)
                return (null, "Seat not found in this branch");
            var busy = known.Where(s => !free.ContainsKey(s.Seatid)).Select(s => s.Seatname).ToList();
            if (busy.Count > 0)
                return (null, $"{string.Join(", ", busy)} not free");
            if (ids.Count < token.Guests)
                return (null, $"Pick {token.Guests} seats for {token.Guests} guests ({ids.Count} picked)");
            var seats = ids.Select(id => free[id]).OrderBy(s => s.Tableid).ThenBy(s => s.Seatno).ToList();
            var used = tables.Select(t => t.Table).Where(t => seats.Any(s => s.Tableid == t.Tableid)).ToList();
            return (new SeatPlan(seats, used), null);
        }

        if (tableIds is { Count: > 0 })
        {
            var chosen = tables.Where(t => tableIds.Contains(t.Table.Tableid)).ToList();
            if (chosen.Count != tableIds.Distinct().Count())
                return (null, "Table not found, blocked, or it still has an old open order");
            int freeSeats = chosen.Sum(t => t.Free.Count);
            if (freeSeats < token.Guests)
                return (null, $"Only {freeSeats} free seat(s) there for {token.Guests} guests");
            return (Plan(chosen.OrderByDescending(t => t.Empty).ThenByDescending(t => t.Free.Count), token.Guests), null);
        }
        return (null, "Choose seats first");
    }

    public Task<Party?> HeldPartyAsync(int tokenId) =>
        _context.Parties.FirstOrDefaultAsync(p => p.Tokenid == tokenId && p.Status == PartyStatus.Held);

    // Holds the seats for the token (status Called). Replaces the token's previous hold.
    // false = a seat was taken by someone else at the same moment (nothing is kept).
    public async Task<bool> HoldSeatsAsync(WaitlistToken token, SeatPlan plan, string mode, int? userId)
    {
        var now = DateTime.Now;
        await using (var tx = await _context.Database.BeginTransactionAsync())
        {
            try
            {
                var party = await HeldPartyAsync(token.Tokenid);
                if (party == null)
                {
                    party = new Party
                    {
                        Partycode = token.Tokencode,
                        Bizdate = token.Bizdate,
                        Tokenid = token.Tokenid,
                        Status = PartyStatus.Held,
                        Openedat = now,
                        Createdby = userId,
                        Branchid = token.Branchid,
                        Outletid = token.Outletid
                    };
                    _context.Parties.Add(party);
                }
                else
                {
                    // Ended and saved first, so the seat index never sees the old and the new link together.
                    await _dinein.EndSeatsAsync(party.Partyid);
                }
                party.People = plan.Seats.Count;
                party.Customername = token.Customername;
                party.Phone = token.Mobile;
                party.Notes = token.Notes;
                await _context.SaveChangesAsync();

                foreach (var s in plan.Seats)
                    _context.PartySeats.Add(new PartySeat { Partyid = party.Partyid, Seatid = s.Seatid, Fromtime = now, Branchid = party.Branchid, Outletid = party.Outletid });

                token.Status = TokenStatus.Called;
                // The table link stays empty while called: two tokens may hold seats at one table
                // (ux_waitlist_token_table_held allows one Called token per table).
                token.Tableid = null;
                token.Assignmode = mode;
                token.Calledat = now;
                token.Updatedby = userId;
                _dinein.Audit(DineinEvents.TokenHeld, party.Branchid, party.Outletid, userId, partyId: party.Partyid, tableId: plan.Tables[0].Tableid,
                    newValue: plan.Names, notes: $"{token.Tokencode} {token.Customername} ({token.Guests} guests) - {mode}");
                await _context.SaveChangesAsync();
                await tx.CommitAsync();
            }
            catch (DbUpdateException ex) when (DineinService.IsUniqueViolation(ex))
            {
                await tx.RollbackAsync();
                _context.ChangeTracker.Clear();
                return false;
            }
        }

        await _dinein.SyncTableStatesAsync(token.Branchid!.Value, userId);
        await _context.SaveChangesAsync();

        string branchName = await BranchNameAsync(token.Branchid);
        _email.SendTableReady(token, new Table { Tablename = plan.Names }, branchName);
        _whatsApp.SendTableReady(token.Mobile, token.Customername, branchName, token.Tokencode, plan.Names);
        await _dinein.NotifyAsync(token.Branchid);
        return true;
    }

    // The guests sit down: their held seats (or the seats given) become an open party.
    // Returns the party, or an error message.
    public async Task<(Party? party, string? error)> SeatTokenAsync(WaitlistToken token, SeatPlan? chosen, int? userId)
    {
        int branchId = token.Branchid!.Value;
        var bizdate = DateOnly.FromDateTime(DateHelper.GetBusinessDate(DateTime.Now));
        if (!await _context.Workperiods.AnyAsync(w => w.Date == bizdate && w.Branchid == branchId && w.Status == "open"))
            return (null, "There are currently no open work periods");

        var held = await HeldPartyAsync(token.Tokenid);
        if (chosen != null || held == null)
        {
            var plan = chosen ?? await FindBestSeatsAsync(branchId, token.Guests);
            if (plan == null)
                return (null, $"No free seats for {token.Guests} guests right now");
            if (!await HoldSeatsAsync(token, plan, chosen != null ? "Manual" : "Auto", userId))
                return (null, "A seat was just taken by another party. Refresh and try again.");
            held = await HeldPartyAsync(token.Tokenid);
            if (held == null)
                return (null, "The seats could not be held. Try again.");
        }

        var seats = await _context.PartySeats.Where(p => p.Partyid == held.Partyid && p.Totime == null)
            .Join(_context.Seats, p => p.Seatid, s => s.Seatid, (p, s) => s).OrderBy(s => s.Tableid).ThenBy(s => s.Seatno).ToListAsync();
        string code = await _dinein.NextPartyCodeAsync(branchId, bizdate);
        var now = DateTime.Now;
        held.Partycode = code;
        held.Bizdate = bizdate;
        held.Status = PartyStatus.Open;
        held.Colour = _dinein.ColourFor(code);
        held.Captainid = userId;
        held.Createdby = userId;
        held.People = Math.Max(1, seats.Count);
        held.Openedat = now;

        token.Status = TokenStatus.Seated;
        token.Tableid = seats.FirstOrDefault()?.Tableid;
        token.Seatedat = now;
        token.Closedat = now;
        token.Updatedby = userId;
        _dinein.Audit(DineinEvents.TokenSeated, held.Branchid, held.Outletid, userId, partyId: held.Partyid, tableId: token.Tableid,
            newValue: string.Join(",", seats.Select(s => s.Seatname)), notes: $"{token.Tokencode} seated as {code}, {held.People} people");
        if (token.Tableid.HasValue)
            AddHistory(token.Tableid.Value, token.Branchid, token.Outletid, TableEvents.Seated, userId, tokenId: token.Tokenid,
                notes: $"{token.Tokencode} {token.Customername} as {code}: {string.Join(" ", seats.Select(s => s.Seatname))}");
        await _context.SaveChangesAsync();
        await SeatsChangedAsync(branchId, userId, assign: false);
        return (held, null);
    }

    // Cancel / no-show of a called token: its seats are free again. No save.
    public async Task<bool> ReleaseHoldAsync(WaitlistToken token, string status, int? userId)
    {
        var held = await HeldPartyAsync(token.Tokenid);
        if (held == null)
            return false;
        await _dinein.EndSeatsAsync(held.Partyid);
        held.Status = PartyStatus.Closed;
        held.Closedat = DateTime.Now;
        held.Notes = $"Token {status}";
        _dinein.Audit(DineinEvents.TokenReleased, held.Branchid, held.Outletid, userId, partyId: held.Partyid, notes: $"{token.Tokencode} {status}");
        return true;
    }

    // Seats changed (party closed, seat released / moved, bill settled, hold dropped): table states
    // follow, waiting tokens get the free seats, and the screens refresh. Never throws.
    public async Task SeatsChangedAsync(int? branchId, int? userId, bool assign = true)
    {
        if (branchId is not int branch)
            return;
        try
        {
            await _dinein.SyncTableStatesAsync(branch, userId);
            await _context.SaveChangesAsync();
            if (assign)
                await AutoAssignAsync(branch, userId);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Updating seats for the waitlist failed");
        }
        await _dinein.NotifyAsync(branch);
        await NotifyAsync(branch);
    }

    // Seat-wise auto-assign: waiting tokens in arrival order get free seats (a token that does not
    // fit is skipped, so a smaller one behind it can sit).
    private async Task<int> AutoAssignSeatsAsync(int branchId, int? userId)
    {
        var since = DateOnly.FromDateTime(DateHelper.GetBusinessDate(DateTime.Now)).AddDays(-1);
        var waiting = await _context.WaitlistTokens.AsNoTracking()
            .Where(t => t.Branchid == branchId && t.Bizdate >= since && t.Status == TokenStatus.Waiting)
            .OrderBy(t => t.Createdat).Select(t => t.Tokenid).ToListAsync();
        int assigned = 0;
        foreach (int id in waiting)
        {
            for (int attempt = 0; attempt < 2; attempt++)
            {
                var token = await _context.WaitlistTokens.FirstAsync(t => t.Tokenid == id);
                if (token.Status != TokenStatus.Waiting)
                    break;
                var plan = await FindBestSeatsAsync(branchId, token.Guests);
                if (plan == null)
                    break;
                if (await HoldSeatsAsync(token, plan, "Auto", userId))
                {
                    assigned++;
                    break;
                }
            }
        }
        return assigned;
    }

    // Seats held for / given to tokens, for the queue and the calling display: tokenid -> text.
    public async Task<Dictionary<int, (int partyid, string seats, string tables, int? floorid)>> TokenSeatsAsync(IEnumerable<int> tokenIds)
    {
        var ids = tokenIds.ToList();
        var parties = await _context.Parties.AsNoTracking()
            .Where(p => p.Tokenid != null && ids.Contains(p.Tokenid.Value) && p.Status != PartyStatus.Closed)
            .Select(p => new { p.Partyid, Tokenid = p.Tokenid!.Value }).ToListAsync();
        var partyIds = parties.Select(p => p.Partyid).ToList();
        var rows = await _context.PartySeats.AsNoTracking().Where(ps => partyIds.Contains(ps.Partyid) && ps.Totime == null)
            .Join(_context.Seats, ps => ps.Seatid, s => s.Seatid, (ps, s) => new { ps.Partyid, s.Seatid, s.Seatname, s.Seatno, s.Tableid })
            .Join(_context.Tables, x => x.Tableid, t => t.Tableid, (x, t) => new { x.Partyid, x.Seatid, x.Seatname, x.Seatno, x.Tableid, t.Tablename, t.Floorid })
            .ToListAsync();
        var result = new Dictionary<int, (int, string, string, int?)>();
        foreach (var p in parties)
        {
            var mine = rows.Where(r => r.Partyid == p.Partyid).OrderBy(r => r.Tableid).ThenBy(r => r.Seatno).ToList();
            if (mine.Count == 0)
                continue;
            var plan = new SeatPlan(
                mine.Select(r => new Seat { Seatid = r.Seatid, Seatname = r.Seatname, Seatno = r.Seatno, Tableid = r.Tableid }).ToList(),
                mine.GroupBy(r => r.Tableid).Select(g => new Table { Tableid = g.Key, Tablename = g.First().Tablename }).ToList());
            result[p.Tokenid] = (p.Partyid, plan.Names, plan.TableNames, mine[0].Floorid);
        }
        return result;
    }

    private static IEnumerable<List<T>> Combinations<T>(List<T> items, int size, int start = 0)
    {
        if (size == 0)
        {
            yield return new List<T>();
            yield break;
        }
        for (int i = start; i <= items.Count - size; i++)
            foreach (var rest in Combinations(items, size - 1, i + 1))
            {
                rest.Insert(0, items[i]);
                yield return rest;
            }
    }
}
