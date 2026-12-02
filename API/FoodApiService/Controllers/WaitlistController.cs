using FoodApiService.Models;
using FoodApiService.Service;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Controllers;

public class CreateTokenRequest
{
    public string? CustomerName { get; set; }
    public string? Mobile { get; set; }
    public string? Email { get; set; }
    public int Guests { get; set; }
    public string? Notes { get; set; }

    // Outlet owner only: the branch to queue at (others always use their own branch).
    public int? BranchId { get; set; }
}

public class AssignTokenRequest
{
    // Null = let the system pick the smallest free table that fits.
    public int? TableId { get; set; }

    // Several tables of one floor for a big party (combined into the biggest one); overrides TableId.
    public List<int>? TableIds { get; set; }

    // Seat flow: the exact seats for the token (overrides TableIds).
    public List<int>? SeatIds { get; set; }
}

// Walk-in token queue of a branch: issue tokens, hold tables for them (system or captain), seat them.
[Route("api/[controller]")]
[Authorize(Roles = "Manager,Admin,SuperAdmin,Captain")]
public class WaitlistController : ControllerBase
{
    private readonly HotelContext _context;
    private readonly ITenantContext _tenant;
    private readonly SeatingService _seating;
    private readonly DocumentNumberService _numbers;
    private readonly EmailService _email;

    public WaitlistController(HotelContext context, ITenantContext tenant, SeatingService seating, DocumentNumberService numbers, EmailService email, WhatsAppService whatsApp)
    {
        _context = context;
        _tenant = tenant;
        _seating = seating;
        _numbers = numbers;
        _email = email;
        _whatsApp = whatsApp;
    }

    private readonly WhatsAppService _whatsApp;

    private static DateOnly Today => DateOnly.FromDateTime(DateHelper.GetBusinessDate(DateTime.Now));

    // Active tokens (Waiting / Called) from today and yesterday, so a queue survives midnight.
    private IQueryable<WaitlistToken> ActiveTokens(int branchId)
    {
        var since = Today.AddDays(-1);
        return _context.WaitlistTokens.Where(t => t.Branchid == branchId && t.Bizdate >= since && TokenStatus.Active.Contains(t.Status));
    }

    // Queue of one branch: active tokens first (in arrival order), then today's closed ones.
    [HttpGet]
    public async Task<IActionResult> GetQueue([FromQuery] int? branchId = null, [FromQuery] bool includeClosed = true)
    {
        var tenant = await _tenant.GetAsync();
        int branch = tenant.ResolveBranch(branchId);
        var today = Today;

        var tokens = await _context.WaitlistTokens.AsNoTracking()
            .Where(t => t.Branchid == branch && t.Bizdate >= today.AddDays(-1)
                        && (TokenStatus.Active.Contains(t.Status) || (includeClosed && t.Bizdate == today)))
            .OrderBy(t => t.Createdat)
            .Select(t => new
            {
                t.Tokenid, t.Tokencode, t.Customername, t.Mobile, t.Email, t.Guests, t.Notes, t.Status,
                t.Tableid, Tablename = t.Table != null ? t.Table.Tablename : null, t.Assignmode,
                t.Createdat, t.Calledat, t.Seatedat, t.Closedat,
                Combinedtables = _context.Tables
                    .Where(m => m.Mergedinto != null && m.Mergedinto == t.Tableid
                                && (t.Status == TokenStatus.Called || t.Status == TokenStatus.Seated))
                    .OrderBy(m => m.Tablename).Select(m => m.Tablename).ToList()
            })
            .ToListAsync();

        int suitableTables = await _context.Tables.CountAsync(t => t.Branchid == branch && t.Status == true && t.Tablestate != TableStates.Blocked);
        var seatsOf = _seating.SeatMode ? await _seating.TokenSeatsAsync(tokens.Select(t => t.Tokenid)) : new();
        var now = DateTime.Now;
        int position = 0;
        var list = tokens.Select(t =>
        {
            int? pos = t.Status == TokenStatus.Waiting ? ++position : null;
            return new
            {
                t.Tokenid, t.Tokencode, t.Customername, t.Mobile, t.Email, t.Guests, t.Notes, t.Status,
                t.Tableid,
                Tablename = seatsOf.TryGetValue(t.Tokenid, out var st) ? st.tables : t.Tablename,
                t.Combinedtables, t.Assignmode, t.Createdat, t.Calledat, t.Seatedat, t.Closedat,
                // Seat flow: "Table 3: 3C 3D" held for / given to the token, and its party.
                Seats = seatsOf.TryGetValue(t.Tokenid, out var st2) ? st2.seats : null,
                Partyid = seatsOf.TryGetValue(t.Tokenid, out var st3) ? st3.partyid : (int?)null,
                Position = pos,
                EstimatedMinutes = pos.HasValue ? Estimate(pos.Value - 1, suitableTables) : (int?)null,
                WaitingMinutes = (int)((t.Seatedat ?? t.Closedat ?? now) - t.Createdat).TotalMinutes,
                HoldOverdue = t.Status == TokenStatus.Called && t.Calledat.HasValue && (now - t.Calledat.Value).TotalMinutes > _seating.Settings.HoldMinutes
            };
        }).ToList();

        return Ok(new
        {
            status = "Success",
            message = "Waitlist fetched successfully",
            data = list,
            summary = new
            {
                branchId = branch,
                waiting = list.Count(t => t.Status == TokenStatus.Waiting),
                called = list.Count(t => t.Status == TokenStatus.Called),
                seatedToday = list.Count(t => t.Status == TokenStatus.Seated),
                autoAssign = _seating.Settings.AutoAssign,
                seatMode = _seating.SeatMode,
                emailEnabled = _email.IsConfigured,
                // The screen keeps "waiting N min" / "not arrived" current between updates with these.
                holdMinutes = _seating.Settings.HoldMinutes,
                serverTime = now
            }
        });
    }

    // TV calling display: Called tokens only (a table is held for them), oldest call first.
    // A token drops off once it is seated (table occupied), cancelled or marked no-show.
    // No mobile / email here, the screen is public.
    [HttpGet("Display")]
    public async Task<IActionResult> GetDisplay([FromQuery] int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        int branch = tenant.ResolveBranch(branchId);
        var since = Today.AddDays(-1);

        var called = await _context.WaitlistTokens.AsNoTracking()
            .Where(t => t.Branchid == branch && t.Bizdate >= since && t.Status == TokenStatus.Called)
            .OrderBy(t => t.Calledat).ThenBy(t => t.Tokenid)
            .Select(t => new
            {
                t.Tokenid, t.Tokencode, t.Customername, t.Guests, t.Calledat,
                t.Tableid,
                Tablename = t.Table != null ? t.Table.Tablename : null,
                Floorname = t.Table != null ? _context.Floors.Where(f => f.Floorid == t.Table.Floorid).Select(f => f.Floorname).FirstOrDefault() : null,
                Combinedtables = _context.Tables
                    .Where(m => m.Mergedinto != null && m.Mergedinto == t.Tableid)
                    .OrderBy(m => m.Tablename).Select(m => m.Tablename).ToList()
            })
            .ToListAsync();

        int waiting = await ActiveTokens(branch).CountAsync(t => t.Status == TokenStatus.Waiting);
        object data = called;
        if (_seating.SeatMode)
        {
            var seatsOf = await _seating.TokenSeatsAsync(called.Select(t => t.Tokenid));
            var floors = await _context.Floors.AsNoTracking().Where(f => f.Branchid == branch).ToDictionaryAsync(f => f.Floorid, f => f.Floorname);
            data = called.Select(t =>
            {
                bool has = seatsOf.TryGetValue(t.Tokenid, out var st);
                return new
                {
                    t.Tokenid, t.Tokencode, t.Customername, t.Guests, t.Calledat,
                    t.Tableid,
                    Tablename = has ? st.tables : t.Tablename,
                    Floorname = has && st.floorid.HasValue ? floors.GetValueOrDefault(st.floorid.Value) : t.Floorname,
                    t.Combinedtables,
                    Seats = has ? st.seats : null
                };
            }).ToList();
        }
        return Ok(new
        {
            status = "Success",
            message = "Calling display fetched successfully",
            data,
            summary = new { branchId = branch, branchName = await _seating.BranchNameAsync(branch), waiting, serverTime = DateTime.Now }
        });
    }

    // Token booking form: the stored name of an existing customer with this mobile (branch-scoped).
    // Returns only the name, since the booking screen faces the public. data = null when unknown.
    [HttpGet("KnownCustomer")]
    public async Task<IActionResult> KnownCustomer([FromQuery] string? mobile, [FromQuery] int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        int branch = tenant.ResolveBranch(branchId);
        var known = (await PhoneMatch.FindAsync(_context.Customers.Where(c => c.Branchid == branch), mobile))
            .FirstOrDefault(c => !string.IsNullOrWhiteSpace(c.Name));
        return Ok(new { status = "Success", data = known == null ? null : new { name = known.Name!.Trim() } });
    }

    [HttpPost]
    public async Task<IActionResult> CreateToken([FromBody] CreateTokenRequest request)
    {
        string name = request.CustomerName?.Trim() ?? "";
        string mobile = request.Mobile?.Trim() ?? "";
        string? email = string.IsNullOrWhiteSpace(request.Email) ? null : request.Email.Trim();

        if (name.Length == 0 || name.Length > 100)
            return BadRequest(new { status = "Error", message = "Customer name is required (max 100 characters)" });
        if (mobile.Length < 6 || mobile.Length > 20 || !mobile.All(c => char.IsDigit(c) || c == '+' || c == ' ' || c == '-'))
            return BadRequest(new { status = "Error", message = "Enter a valid mobile number" });
        if (email != null && (email.Length > 150 || !System.Net.Mail.MailAddress.TryCreate(email, out _)))
            return BadRequest(new { status = "Error", message = "Enter a valid email address" });
        if (request.Guests < 1 || request.Guests > 50)
            return BadRequest(new { status = "Error", message = "Guests must be between 1 and 50" });

        var tenant = await _tenant.GetAsync();
        int branch = tenant.ResolveBranch(request.BranchId);
        if (branch <= 0)
            return BadRequest(new { status = "Error", message = "Your user has no branch" });

        // A number already in the customer master keeps its stored name (phone = customer).
        var known = (await PhoneMatch.FindAsync(_context.Customers.Where(c => c.Branchid == branch), mobile)).FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(known?.Name))
            name = known.Name.Trim();

        // One active token per mobile number in a branch.
        var existing = await ActiveTokens(branch).AsNoTracking().FirstOrDefaultAsync(t => t.Mobile == mobile);
        if (existing != null)
            return Conflict(new { status = "Error", message = $"This mobile number already has token {existing.Tokencode} ({existing.Status})", data = new { existing.Tokenid, existing.Tokencode } });

        var today = Today;
        int number = await _numbers.NextValueAsync(DocumentNumberService.Token, branch, today);
        var token = new WaitlistToken
        {
            Tokencode = $"T-{number:D3}",
            Bizdate = today,
            Customername = name,
            Mobile = mobile,
            Email = email,
            Guests = request.Guests,
            Notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim(),
            Status = TokenStatus.Waiting,
            Createdat = DateTime.Now,
            Createdby = tenant.UserId
        };
        token.StampBranch(tenant, branch);
        _context.WaitlistTokens.Add(token);
        await _context.SaveChangesAsync();

        int ahead = await ActiveTokens(branch).CountAsync(t => t.Status == TokenStatus.Waiting && t.Createdat < token.Createdat);
        int suitableTables = await _context.Tables.CountAsync(t => t.Branchid == branch && t.Status == true && t.Tablestate != TableStates.Blocked);
        int estimate = Estimate(ahead, suitableTables);
        string branchName = await _seating.BranchNameAsync(branch);
        _email.SendTokenCreated(token, branchName, ahead, estimate);
        _whatsApp.SendTokenBooked(token.Mobile, token.Customername, branchName, token.Tokencode, ahead, estimate);

        await _seating.AutoAssignAsync(branch, tenant.UserId);
        await _seating.NotifyAsync(branch);

        // Re-read: auto-assign may already have held a table for this token.
        var saved = await _context.WaitlistTokens.AsNoTracking().Include(t => t.Table).FirstAsync(t => t.Tokenid == token.Tokenid);
        // Seat flow: the seats held for it ("Table 2: 2C 2D") instead of a table.
        string? heldAt = saved.Table?.Tablename;
        if (_seating.SeatMode && (await _seating.TokenSeatsAsync(new[] { saved.Tokenid })).TryGetValue(saved.Tokenid, out var held))
            heldAt = held.seats;
        return Ok(new
        {
            status = "Success",
            message = $"Token {saved.Tokencode} created",
            data = new
            {
                saved.Tokenid, saved.Tokencode, saved.Customername, saved.Mobile, saved.Email, saved.Guests, saved.Status,
                saved.Tableid, Tablename = heldAt, saved.Createdat,
                PartiesAhead = ahead,
                EstimatedMinutes = estimate,
                EmailSent = _email.IsConfigured && saved.Email != null
            }
        });
    }

    // The table the system would pick for this token right now.
    [HttpGet("{id}/Suggest")]
    public async Task<IActionResult> Suggest(int id)
    {
        var tenant = await _tenant.GetAsync();
        var token = await _context.WaitlistTokens.AsNoTracking().ForBranch(tenant).FirstOrDefaultAsync(t => t.Tokenid == id);
        if (token == null)
            return NotFound(new { status = "Error", message = "Token not found" });

        if (_seating.SeatMode)
        {
            var own = await _seating.HeldPartyAsync(token.Tokenid);
            var seats = await _seating.FindBestSeatsAsync(token.Branchid!.Value, token.Guests, own?.Partyid);
            return Ok(new
            {
                status = "Success",
                message = seats == null ? $"No free seats for {token.Guests} guests right now" : $"Suggested {seats.Names}",
                data = seats == null ? null : new
                {
                    seats.Tables[0].Tableid, seats.Tables[0].Tablename, Capacity = seats.Seats.Count, seats.Tables[0].Floorid,
                    tableIds = seats.Tables.Select(t => t.Tableid), tablenames = seats.TableNames,
                    seatIds = seats.Seats.Select(s => s.Seatid), seatnames = seats.Names
                }
            });
        }

        var plan = await _seating.FindBestPlanAsync(token.Branchid!.Value, token.Guests);
        return Ok(new
        {
            status = "Success",
            message = plan == null ? "No free table fits this party right now" : $"Suggested {plan.Names}",
            data = plan == null ? null : new
            {
                plan.Main.Tableid, plan.Main.Tablename, plan.Capacity, plan.Main.Floorid,
                tableIds = plan.Tables.Select(t => t.Tableid), tablenames = plan.Names
            }
        });
    }

    // Holds a table for the token: the given table (captain's choice) or the best free one (system).
    [HttpPost("{id}/Assign")]
    public async Task<IActionResult> Assign(int id, [FromBody] AssignTokenRequest? request)
    {
        var tenant = await _tenant.GetAsync();
        var token = await _context.WaitlistTokens.ForBranch(tenant).FirstOrDefaultAsync(t => t.Tokenid == id);
        if (token == null)
            return NotFound(new { status = "Error", message = "Token not found" });
        if (!TokenStatus.Active.Contains(token.Status))
            return BadRequest(new { status = "Error", message = $"Token is already {token.Status}" });

        int branch = token.Branchid!.Value;
        if (_seating.SeatMode)
        {
            SeatPlan? seats;
            string how = "Manual";
            if (HasChoice(request))
            {
                var (picked, why) = await _seating.ChosenSeatsAsync(token, request!.SeatIds, ChosenTableIds(request));
                if (picked == null)
                    return BadRequest(new { status = "Error", message = why });
                seats = picked;
            }
            else
            {
                var own = await _seating.HeldPartyAsync(token.Tokenid);
                seats = await _seating.FindBestSeatsAsync(branch, token.Guests, own?.Partyid);
                if (seats == null)
                    return BadRequest(new { status = "Error", message = $"No free seats for {token.Guests} guests right now" });
                how = "Auto";
            }
            if (!await _seating.HoldSeatsAsync(token, seats, how, tenant.UserId))
                return Conflict(new { status = "Error", message = "A seat was just taken. Please try again." });
            await _seating.NotifyAsync(branch);
            return Ok(new
            {
                status = "Success",
                message = $"{token.Tokencode} -> {seats.Names}",
                data = new { token.Tokenid, seats.Tables[0].Tableid, seats.Tables[0].Tablename, tablenames = seats.TableNames, seatnames = seats.Names }
            });
        }

        TablePlan? plan;
        string mode;
        var chosen = ChosenTableIds(request);
        if (chosen.Count > 0)
        {
            var (picked, error) = await LoadPlanAsync(chosen, branch);
            if (picked == null)
                return NotFound(new { status = "Error", message = error });
            plan = picked;

            string? reason = await _seating.CannotHoldReasonAsync(plan, token.Guests, token.Tokenid);
            if (reason != null)
                return BadRequest(new { status = "Error", message = reason });
            mode = "Manual";
        }
        else
        {
            plan = await _seating.FindBestPlanAsync(branch, token.Guests);
            if (plan == null)
                return BadRequest(new { status = "Error", message = $"No free table for {token.Guests} guests right now" });
            mode = "Auto";
        }

        if (!await _seating.TryHoldAsync(token, plan, mode, tenant.UserId))
            return Conflict(new { status = "Error", message = "That table was just given to another token. Please try again." });

        await _seating.NotifyAsync(branch);
        return Ok(new { status = "Success", message = $"{token.Tokencode} -> {plan.Names}", data = new { token.Tokenid, token.Tableid, plan.Main.Tablename, tablenames = plan.Names } });
    }

    // The party sits down: at its held table, or directly at a given free table.
    [HttpPost("{id}/Seat")]
    public async Task<IActionResult> Seat(int id, [FromBody] AssignTokenRequest? request)
    {
        var tenant = await _tenant.GetAsync();
        var token = await _context.WaitlistTokens.ForBranch(tenant).FirstOrDefaultAsync(t => t.Tokenid == id);
        if (token == null)
            return NotFound(new { status = "Error", message = "Token not found" });
        if (!TokenStatus.Active.Contains(token.Status))
            return BadRequest(new { status = "Error", message = $"Token is already {token.Status}" });

        int branch = token.Branchid!.Value;
        if (_seating.SeatMode)
        {
            SeatPlan? picked = null;
            if (HasChoice(request))
            {
                var (p, why) = await _seating.ChosenSeatsAsync(token, request!.SeatIds, ChosenTableIds(request));
                if (p == null)
                    return BadRequest(new { status = "Error", message = why });
                picked = p;
            }
            var (party, seatError) = await _seating.SeatTokenAsync(token, picked, tenant.UserId);
            if (party == null)
                return BadRequest(new { status = "Error", message = seatError });
            var seated = await _seating.TokenSeatsAsync(new[] { token.Tokenid });
            bool has = seated.TryGetValue(token.Tokenid, out var st);
            return Ok(new
            {
                status = "Success",
                message = $"{token.Tokencode} seated as {party.Partycode}" + (has ? $" ({st.seats})" : ""),
                data = new { token.Tokenid, token.Tableid, party.Partyid, party.Partycode, seatnames = has ? st.seats : null, tablenames = has ? st.tables : null }
            });
        }

        var chosen = ChosenTableIds(request);
        if (chosen.Count == 0 && token.Status == TokenStatus.Called && token.Tableid.HasValue)
        {
            // the held table plus the tables combined with it
            chosen.Add(token.Tableid.Value);
            chosen.AddRange(await _context.Tables.Where(t => t.Mergedinto == token.Tableid).Select(t => t.Tableid).ToListAsync());
        }
        if (chosen.Count == 0)
            return BadRequest(new { status = "Error", message = "Choose a table first" });

        var (plan, error) = await LoadPlanAsync(chosen, branch);
        if (plan == null)
            return NotFound(new { status = "Error", message = error });
        var table = plan.Main;

        string? reason = await _seating.CannotHoldReasonAsync(plan, token.Guests, token.Tokenid);
        if (reason != null)
            return BadRequest(new { status = "Error", message = reason });

        int? previousTable = token.Status == TokenStatus.Called ? token.Tableid : null;
        if (previousTable.HasValue && previousTable != table.Tableid)
            _seating.AddHistory(previousTable.Value, token.Branchid, token.Outletid, TableEvents.TokenReleased, tenant.UserId,
                tokenId: token.Tokenid, notes: $"{token.Tokencode} seated at {plan.Names} instead");
        await _seating.CombineAsync(token, previousTable, plan, TableStates.Occupied, tenant.UserId);

        token.Status = TokenStatus.Seated;
        token.Tableid = table.Tableid;
        token.Seatedat = DateTime.Now;
        token.Closedat = token.Seatedat;
        token.Updatedby = tenant.UserId;
        _seating.SetState(table, TableStates.Occupied, tenant.UserId, TableEvents.Seated, token.Tokenid,
            $"{token.Tokencode} {token.Customername} ({token.Guests} guests)");
        await _context.SaveChangesAsync();

        await _seating.NotifyAsync(branch);
        return Ok(new { status = "Success", message = $"{token.Tokencode} seated at {plan.Names}", data = new { token.Tokenid, table.Tableid, table.Tablename, table.Floorid, tablenames = plan.Names } });
    }

    [HttpPost("{id}/Cancel")]
    public Task<IActionResult> Cancel(int id) => Close(id, TokenStatus.Cancelled);

    [HttpPost("{id}/NoShow")]
    public Task<IActionResult> NoShow(int id) => Close(id, TokenStatus.NoShow);

    private async Task<IActionResult> Close(int id, string status)
    {
        var tenant = await _tenant.GetAsync();
        var token = await _context.WaitlistTokens.ForBranch(tenant).FirstOrDefaultAsync(t => t.Tokenid == id);
        if (token == null)
            return NotFound(new { status = "Error", message = "Token not found" });
        if (!TokenStatus.Active.Contains(token.Status))
            return BadRequest(new { status = "Error", message = $"Token is already {token.Status}" });

        if (_seating.SeatMode)
        {
            bool freed = token.Status == TokenStatus.Called && await _seating.ReleaseHoldAsync(token, status, tenant.UserId);
            token.Status = status;
            token.Closedat = DateTime.Now;
            token.Updatedby = tenant.UserId;
            await _context.SaveChangesAsync();
            // The freed seats can go to the next token in line.
            if (freed)
                await _seating.SeatsChangedAsync(token.Branchid, tenant.UserId);
            else
                await _seating.NotifyAsync(token.Branchid);
            return Ok(new { status = "Success", message = $"{token.Tokencode} marked {status}" });
        }

        bool freedTable = token.Status == TokenStatus.Called && token.Tableid.HasValue;
        if (freedTable)
            _seating.AddHistory(token.Tableid!.Value, token.Branchid, token.Outletid, TableEvents.TokenReleased, tenant.UserId,
                tokenId: token.Tokenid, notes: $"{token.Tokencode} {status}");

        if (freedTable)
        {
            // tables combined with the held one are free again
            var held = await _context.Tables.FirstAsync(t => t.Tableid == token.Tableid);
            await _seating.CombineAsync(token, null, new TablePlan(held, new List<Table>()), TableStates.Available, tenant.UserId);
        }

        token.Status = status;
        token.Closedat = DateTime.Now;
        token.Updatedby = tenant.UserId;
        await _context.SaveChangesAsync();

        // The released table can go to the next party in line.
        if (freedTable)
            await _seating.AutoAssignAsync(token.Branchid!.Value, tenant.UserId);
        await _seating.NotifyAsync(token.Branchid);
        return Ok(new { status = "Success", message = $"{token.Tokencode} marked {status}" });
    }

    private static bool HasChoice(AssignTokenRequest? request) =>
        request?.SeatIds is { Count: > 0 } || request?.TableIds is { Count: > 0 } || request?.TableId is > 0;

    private static List<int> ChosenTableIds(AssignTokenRequest? request)
    {
        if (request?.TableIds is { Count: > 0 } ids)
            return ids.Distinct().ToList();
        return request?.TableId is int id ? new List<int> { id } : new List<int>();
    }

    // The chosen tables of this branch; the biggest one is the main table.
    private async Task<(TablePlan? plan, string? error)> LoadPlanAsync(List<int> tableIds, int branch)
    {
        var tables = await _context.Tables.Where(t => tableIds.Contains(t.Tableid) && t.Branchid == branch).ToListAsync();
        if (tables.Count != tableIds.Count)
            return (null, "Table not found in this branch");
        var ordered = tables.OrderByDescending(t => t.Capacity).ThenBy(t => t.Tablename).ToList();
        return (new TablePlan(ordered[0], ordered.Skip(1).ToList()), null);
    }

    // Rough wait: parties ahead share the branch's tables, MinutesPerParty each.
    private int Estimate(int partiesAhead, int tables)
    {
        int perTable = (int)Math.Ceiling((partiesAhead + 1) / (double)Math.Max(1, tables));
        return partiesAhead == 0 ? 0 : perTable * _seating.Settings.MinutesPerParty;
    }
}
