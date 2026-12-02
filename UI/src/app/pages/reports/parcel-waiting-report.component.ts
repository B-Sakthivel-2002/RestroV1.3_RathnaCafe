import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';

// Take-away / home delivery: minutes from the order to the kitchen's last update (ready or handed over).
@Component({
  selector: 'app-parcel-waiting-report',
  standalone: true,
  imports: [CommonModule, FormsModule, ReportShellComponent],
  template: `
    <app-report-shell title="Parcel Waiting Time" fileName="ParcelWaitingTime" (load)="run($event)"
      hint="Minutes from the order to the kitchen marking it ready (or handed over). Approximate: only the latest kitchen time is stored.">
      <div class="dt-bg" filters>
        <label class="ssb-tt">Target (min)</label>
        <input type="number" min="1" class="form-control rp-filter" [(ngModel)]="target" />
      </div>
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res; as r) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Parcel orders</span><b>{{ r.summary.orders }}</b></div>
          <div class="rp-kpi"><span>Average</span><b>{{ r.summary.avgminutes }} min</b></div>
          <div class="rp-kpi"><span>Median</span><b>{{ r.summary.medianminutes }} min</b></div>
          <div class="rp-kpi"><span>Longest</span><b>{{ r.summary.maxminutes }} min</b></div>
          <div class="rp-kpi"><span>Over {{ r.summary.target }} min</span><b [class.rp-down]="r.summary.late > 0">{{ r.summary.late }}</b><small class="rp-muted">{{ r.summary.latepercent }}% of timed</small></div>
        </div>
        <table class="table custom-table export" data-sheet="Parcel orders">
          <thead><tr>
            <th>Order No</th><th>Type</th><th>Customer</th><th>Ordered At</th><th>Ready At</th><th class="rp-right">Minutes</th><th>Kitchen</th><th>Bill</th>
          </tr></thead>
          <tbody>
            @for (o of r.data; track o.orderid) {
              <tr [class.rp-late]="o.late">
                <td>{{ o.ordernumber }}</td><td>{{ o.ordertype }}</td><td>{{ o.customer }}</td>
                <td>{{ o.orderedat | date:'hh:mm a' }}</td><td>{{ o.readyat | date:'hh:mm a' }}</td>
                <td class="rp-right">{{ o.minutes ?? '-' }}</td><td>{{ o.kitchen }}</td><td>{{ o.bill }}</td>
              </tr>
            } @empty { <tr><td colspan="8" class="text-center">No parcel orders for these dates</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class ParcelWaitingReportComponent extends ReportPageBase {
  protected readonly report = 'ParcelWaitingTime';
  target: number | null = null;

  protected override extra(): Record<string, any> {
    return this.target ? { targetMinutes: this.target } : {};
  }

  protected override loaded(): void {
    if (!this.target) this.target = this.res?.summary?.target ?? null;
  }
}
