using FoodApiService.Models;
using FoodApiService.Service;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Controllers;

// The open work period of the signed-in user's branch, shown in the top menu for every role.
[Route("api/[controller]")]
[Authorize]
public class WorkPeriodStatusController : Controller
{
    private readonly HotelContext _context;
    private readonly ITenantContext _tenant;

    public WorkPeriodStatusController(HotelContext context, ITenantContext tenant)
    {
        _context = context;
        _tenant = tenant;
    }

    // { open: true, date: "2026-12-16", openedAt } or { open: false } when the branch has no open work period.
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var tenant = await _tenant.GetAsync();
        var wp = await _context.Workperiods.AsNoTracking()
            .Where(w => w.Branchid == tenant.BranchId && w.Status == "open")
            .OrderByDescending(w => w.Id)
            .Select(w => new { w.Date, w.Openedat })
            .FirstOrDefaultAsync();
        return Ok(new
        {
            status = "Success",
            open = wp != null,
            date = wp?.Date.ToString("yyyy-MM-dd"),
            openedAt = wp?.Openedat,
            keepOpen = WorkDay.KeepOpen   // appsettings MakeworkPeriodOpen
        });
    }
}
