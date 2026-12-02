import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { BarChartComponent, BarPoint } from '../../shared/component/bar-chart.component';
import { ReportPageBase } from './report-page.base';

// Sales as charts: by day, by hour, by order type, payment mode and category (Statistics data).
@Component({
  selector: 'app-sales-chart-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent, BarChartComponent],
  template: `
    <app-report-shell title="Sales Chart" fileName="SalesChart" [exportable]="false" (load)="run($event)">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res; as r) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Net sales</span><b>{{ r.summary.net | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Bills</span><b>{{ r.summary.bills }}</b></div>
          <div class="rp-kpi"><span>Average bill</span><b>{{ r.summary.avgbill | number:'1.2-2' }}</b></div>
        </div>
        <div class="rp-card mb-3"><app-bar-chart [title]="days.length > 1 ? 'Sales by day' : 'Sales on the day'" [points]="days"></app-bar-chart></div>
        <div class="rp-card mb-3"><app-bar-chart title="Sales by hour" [points]="hours"></app-bar-chart></div>
        <div class="rp-grid2">
          <div class="rp-card"><app-bar-chart title="By order type" [points]="types" [horizontal]="true"></app-bar-chart></div>
          <div class="rp-card"><app-bar-chart title="By payment mode" [points]="payments" [horizontal]="true"></app-bar-chart></div>
          <div class="rp-card"><app-bar-chart title="By category (item sales)" [points]="categories" [horizontal]="true"></app-bar-chart></div>
          <div class="rp-card"><app-bar-chart title="By weekday" [points]="weekdays"></app-bar-chart></div>
        </div>
      }
    </app-report-shell>
  `
})
export class SalesChartReportComponent extends ReportPageBase {
  protected readonly report = 'Statistics';
  days: BarPoint[] = [];
  hours: BarPoint[] = [];
  types: BarPoint[] = [];
  payments: BarPoint[] = [];
  categories: BarPoint[] = [];
  weekdays: BarPoint[] = [];

  protected override loaded(): void {
    const r = this.res || {};
    this.days = (r.byDay || []).map((d: any) => ({ label: new Date(d.date).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }), value: d.amount }));
    // Opening hours only: from the first to the last hour with a bill.
    const hrs = r.byHour || [];
    const first = hrs.findIndex((h: any) => h.bills > 0);
    const last = hrs.length - 1 - [...hrs].reverse().findIndex((h: any) => h.bills > 0);
    this.hours = first < 0 ? [] : hrs.slice(first, last + 1).map((h: any) => ({ label: String(h.hour).padStart(2, '0'), value: h.amount }));
    this.types = (r.byOrderType || []).map((x: any) => ({ label: x.name, value: x.amount }));
    this.payments = (r.byPayment || []).map((x: any) => ({ label: x.name, value: x.amount }));
    this.categories = (r.byCategory || []).map((x: any) => ({ label: x.name, value: x.amount }));
    this.weekdays = (r.byWeekday || []).map((x: any) => ({ label: x.day, value: x.amount }));
  }
}
