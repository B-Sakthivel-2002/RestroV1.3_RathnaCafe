import { Directive, inject } from '@angular/core';
import { finalize } from 'rxjs';
import { ReportFilter, ReportsService } from '@appservices/reports.service';
import { StateService } from '@appservices/state.service';

// Common part of the api/Reports pages: load the report for the shell's filter, keep the response,
// show the loading spinner and any API error.
@Directive()
export abstract class ReportPageBase {
  protected abstract readonly report: string;
  res: any = null;
  error = '';
  last: ReportFilter | null = null;

  private readonly reports = inject(ReportsService);
  private readonly state = inject(StateService);

  // Report-specific query values (e.g. target minutes).
  protected extra(): Record<string, any> { return {}; }
  protected loaded(): void { }

  run(filter: ReportFilter): void {
    this.last = filter;
    this.error = '';
    this.state.setLoadingState(true);
    this.reports.get(this.report, { ...filter, ...this.extra() })
      .pipe(finalize(() => this.state.setLoadingState(false)))
      .subscribe({
        next: (r: any) => { this.res = r; this.loaded(); },
        error: (e: any) => { this.res = null; this.error = e?.error?.message || 'Could not load the report. Try again.'; }
      });
  }

  rerun(): void {
    if (this.last) this.run(this.last);
  }

  // "+12.5%" / "-3%" / "new" for a change in percent (null = nothing before).
  change(v: number | null | undefined): string {
    if (v === null || v === undefined) return 'new';
    return (v > 0 ? '+' : '') + v + '%';
  }

  changeClass(v: number | null | undefined): string {
    return v === null || v === undefined || v > 0 ? 'rp-up' : v < 0 ? 'rp-down' : 'rp-muted';
  }
}
