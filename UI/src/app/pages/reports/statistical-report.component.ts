import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';

// The period in numbers: totals, averages and break-ups by order type, payment mode, weekday, hour,
// category and top items. Same bills as the Sales Report.
@Component({
  selector: 'app-statistical-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent],
  template: `
    <app-report-shell title="Statistical Report" fileName="Statistics" (load)="run($event)">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res; as r) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Net sales</span><b>{{ r.summary.net | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Bills</span><b>{{ r.summary.bills }}</b></div>
          <div class="rp-kpi"><span>Average bill</span><b>{{ r.summary.avgbill | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Per day</span><b>{{ r.summary.perday | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Guests (parties)</span><b>{{ r.summary.guests }}</b></div>
          <div class="rp-kpi"><span>Per guest</span><b>{{ r.summary.perguest | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Items sold</span><b>{{ r.summary.itemsqty }}</b></div>
          <div class="rp-kpi"><span>Gross</span><b>{{ r.summary.gross | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Discount</span><b>{{ r.summary.discount | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Tax</span><b>{{ r.summary.tax | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Extra charges</span><b>{{ r.summary.extra | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Complimentary</span><b>{{ r.summary.complimentarybills }}</b><small class="rp-muted">{{ r.summary.complimentaryamount | number:'1.2-2' }}</small></div>
          <div class="rp-kpi"><span>Cancelled bills</span><b>{{ r.summary.cancelledbills }}</b><small class="rp-muted">{{ r.summary.cancelledamount | number:'1.2-2' }}</small></div>
        </div>

        <div class="rp-grid2">
          <div class="rp-card">
            <h4 class="rp-section mt-0">By order type</h4>
            <table class="table custom-table export" data-sheet="Order type">
              <thead><tr><th>Order type</th><th class="rp-right">Bills</th><th class="rp-right">Amount</th><th class="rp-right">Share %</th></tr></thead>
              <tbody>@for (x of r.byOrderType; track x.name) { <tr><td>{{ x.name }}</td><td class="rp-right">{{ x.bills }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td><td class="rp-right">{{ x.share }}</td></tr> }</tbody>
            </table>
          </div>
          <div class="rp-card">
            <h4 class="rp-section mt-0">By payment mode</h4>
            <table class="table custom-table export" data-sheet="Payment mode">
              <thead><tr><th>Payment</th><th class="rp-right">Bills</th><th class="rp-right">Amount</th><th class="rp-right">Share %</th></tr></thead>
              <tbody>@for (x of r.byPayment; track x.name) { <tr><td>{{ x.name }}</td><td class="rp-right">{{ x.bills }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td><td class="rp-right">{{ x.share }}</td></tr> }</tbody>
            </table>
          </div>
          <div class="rp-card">
            <h4 class="rp-section mt-0">By category</h4>
            <table class="table custom-table export" data-sheet="Category">
              <thead><tr><th>Category</th><th class="rp-right">Qty</th><th class="rp-right">Item sales</th></tr></thead>
              <tbody>@for (x of r.byCategory; track x.name) { <tr><td>{{ x.name }}</td><td class="rp-right">{{ x.qty }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td></tr> }</tbody>
            </table>
          </div>
          <div class="rp-card">
            <h4 class="rp-section mt-0">Top items</h4>
            <table class="table custom-table export" data-sheet="Top items">
              <thead><tr><th>Item</th><th class="rp-right">Qty</th><th class="rp-right">Item sales</th></tr></thead>
              <tbody>@for (x of r.topItems; track x.name) { <tr><td>{{ x.name }}</td><td class="rp-right">{{ x.qty }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td></tr> }</tbody>
            </table>
          </div>
          <div class="rp-card">
            <h4 class="rp-section mt-0">By weekday</h4>
            <table class="table custom-table export" data-sheet="Weekday">
              <thead><tr><th>Day</th><th class="rp-right">Bills</th><th class="rp-right">Amount</th></tr></thead>
              <tbody>@for (x of r.byWeekday; track x.day) { <tr><td>{{ x.day }}</td><td class="rp-right">{{ x.bills }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td></tr> }</tbody>
            </table>
          </div>
          <div class="rp-card">
            <h4 class="rp-section mt-0">By hour</h4>
            <table class="table custom-table export" data-sheet="Hour">
              <thead><tr><th>Hour</th><th class="rp-right">Bills</th><th class="rp-right">Amount</th></tr></thead>
              <tbody>
                @for (x of busyHours; track x.hour) { <tr><td>{{ x.hour | number:'2.0' }}:00 - {{ x.hour + 1 | number:'2.0' }}:00</td><td class="rp-right">{{ x.bills }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td></tr> }
                @empty { <tr><td colspan="3" class="text-center">No bills</td></tr> }
              </tbody>
            </table>
          </div>
        </div>
      }
    </app-report-shell>
  `
})
export class StatisticalReportComponent extends ReportPageBase {
  protected readonly report = 'Statistics';
  busyHours: any[] = [];

  protected override loaded(): void {
    this.busyHours = (this.res?.byHour || []).filter((h: any) => h.bills > 0);
  }
}
