import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { BarChartComponent, BarPoint } from '../../shared/component/bar-chart.component';
import { ReportPageBase } from './report-page.base';

// Dine-in sales per table, and per seat for party orders (seat flow).
@Component({
  selector: 'app-table-sales-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent, BarChartComponent],
  template: `
    <app-report-shell title="Table wise Sales Report" fileName="TableSales" (load)="run($event)"
      hint="Item value of billed dine-in orders (before tax, discount and extra charges).">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Tables used</span><b>{{ res.summary.tables }}</b></div>
          <div class="rp-kpi"><span>Bills</span><b>{{ res.summary.bills }}</b></div>
          <div class="rp-kpi"><span>Parties</span><b>{{ res.summary.parties }}</b></div>
          <div class="rp-kpi"><span>Guests</span><b>{{ res.summary.guests }}</b></div>
          <div class="rp-kpi"><span>Item sales</span><b>{{ res.summary.amount | number:'1.2-2' }}</b></div>
        </div>
        @if (res.data.length) {
          <div class="rp-card mb-3"><app-bar-chart title="Sales by table" [points]="chart" [horizontal]="true"></app-bar-chart></div>
        }
        <h4 class="rp-section">By table</h4>
        <table class="table custom-table export" data-sheet="By table">
          <thead><tr>
            <th>Table</th><th>Floor</th><th class="rp-right">Seats</th><th class="rp-right">Orders</th><th class="rp-right">Bills</th>
            <th class="rp-right">Parties</th><th class="rp-right">Guests</th><th class="rp-right">Item Sales</th><th class="rp-right">Per Bill</th>
          </tr></thead>
          <tbody>
            @for (r of res.data; track r.tableid) {
              <tr>
                <td>{{ r.table }}</td><td>{{ r.floor }}</td><td class="rp-right">{{ r.seats }}</td><td class="rp-right">{{ r.orders }}</td>
                <td class="rp-right">{{ r.bills }}</td><td class="rp-right">{{ r.parties }}</td><td class="rp-right">{{ r.guests }}</td>
                <td class="rp-right">{{ r.amount | number:'1.2-2' }}</td><td class="rp-right">{{ r.perbill | number:'1.2-2' }}</td>
              </tr>
            } @empty { <tr><td colspan="9" class="text-center">No dine-in bills for these dates</td></tr> }
          </tbody>
        </table>
        @if (res.seats.length) {
          <h4 class="rp-section">By seat (party orders)</h4>
          <table class="table custom-table export" data-sheet="By seat">
            <thead><tr><th>Seat</th><th>Table</th><th class="rp-right">Items</th><th class="rp-right">Item Sales</th></tr></thead>
            <tbody>
              @for (s of res.seats; track s.seat + s.table) {
                <tr><td>{{ s.seat }}</td><td>{{ s.table }}</td><td class="rp-right">{{ s.qty }}</td><td class="rp-right">{{ s.amount | number:'1.2-2' }}</td></tr>
              }
            </tbody>
          </table>
        }
      }
    </app-report-shell>
  `
})
export class TableSalesReportComponent extends ReportPageBase {
  protected readonly report = 'TableSales';
  chart: BarPoint[] = [];

  protected override loaded(): void {
    this.chart = (this.res?.data || []).map((r: any) => ({ label: r.table, value: r.amount }));
  }
}
