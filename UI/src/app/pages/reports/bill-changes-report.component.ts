import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';

// Bill reopen / cancel and the dine-in changes (item cancels, payment mode changes, seat moves,
// transfers, splits, clubbing) with who did it and who approved it.
@Component({
  selector: 'app-bill-changes-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent],
  template: `
    <app-report-shell title="Bill & KOT Changes" fileName="BillChanges" (load)="run($event)"
      hint="Dates are the day of the change. Tap a type to show only that.">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res) {
        <div class="rp-chips">
          <button type="button" class="rp-chip" [class.on]="!kind" (click)="kind = null">All <b>{{ res.summary.count }}</b></button>
          @for (k of res.summary.byKind; track k.kind) {
            <button type="button" class="rp-chip" [class.on]="kind === k.kind" (click)="kind = kind === k.kind ? null : k.kind">{{ k.kind }} <b>{{ k.count }}</b></button>
          }
        </div>
        <table class="table custom-table export" data-sheet="Changes">
          <thead><tr>
            <th>When</th><th>Change</th><th>Bill / Order</th><th>Party</th><th>Details</th><th>Before</th><th>After</th><th>By</th><th>Approved By</th><th>Branch</th>
          </tr></thead>
          <tbody>
            @for (r of rows; track $index) {
              <tr>
                <td class="text-nowrap">{{ r.at | date:'dd-MM-yyyy hh:mm a' }}</td><td>{{ r.kind }}</td><td>{{ r.reference }}</td><td>{{ r.party }}</td>
                <td>{{ r.details }}</td><td>{{ r.oldvalue }}</td><td>{{ r.newvalue }}</td><td>{{ r.by }}</td><td>{{ r.approvedby }}</td><td>{{ r.branch }}</td>
              </tr>
            } @empty { <tr><td colspan="10" class="text-center">No changes for these dates</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class BillChangesReportComponent extends ReportPageBase {
  protected readonly report = 'BillChanges';
  kind: string | null = null;

  get rows(): any[] {
    const all = this.res?.data || [];
    return this.kind ? all.filter((r: any) => r.kind === this.kind) : all;
  }
}
