import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { BarChartComponent, BarPoint } from '../../shared/component/bar-chart.component';
import { ReportPageBase } from './report-page.base';

// The chosen dates against the same number of days just before: totals, order types, categories,
// items and hours, with the change in %.
@Component({
  selector: 'app-sales-analysis-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent, BarChartComponent],
  template: `
    <app-report-shell title="Sales Analysis" fileName="SalesAnalysis" (load)="run($event)"
      hint="Compares the chosen dates with the same number of days just before them.">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res; as r) {
        <p class="rp-hint mb-2">
          This period: {{ r.period.from | date:'dd-MM-yyyy' }} - {{ r.period.to | date:'dd-MM-yyyy' }} ·
          Before: {{ r.period.prevFrom | date:'dd-MM-yyyy' }} - {{ r.period.prevTo | date:'dd-MM-yyyy' }}
        </p>
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Net sales</span><b>{{ r.current.net | number:'1.2-2' }}</b><small [class]="changeClass(r.change.net)">{{ change(r.change.net) }} · before {{ r.previous.net | number:'1.0-0' }}</small></div>
          <div class="rp-kpi"><span>Bills</span><b>{{ r.current.bills }}</b><small [class]="changeClass(r.change.bills)">{{ change(r.change.bills) }} · before {{ r.previous.bills }}</small></div>
          <div class="rp-kpi"><span>Average bill</span><b>{{ r.current.avgbill | number:'1.2-2' }}</b><small [class]="changeClass(r.change.avgbill)">{{ change(r.change.avgbill) }} · before {{ r.previous.avgbill | number:'1.0-0' }}</small></div>
          <div class="rp-kpi"><span>Guests</span><b>{{ r.current.guests }}</b><small [class]="changeClass(r.change.guests)">{{ change(r.change.guests) }} · before {{ r.previous.guests }}</small></div>
          <div class="rp-kpi"><span>Items sold</span><b>{{ r.current.itemsqty }}</b><small [class]="changeClass(r.change.itemsqty)">{{ change(r.change.itemsqty) }} · before {{ r.previous.itemsqty }}</small></div>
        </div>
        <div class="rp-card mb-3"><app-bar-chart title="Sales by hour" [points]="hours" [legend]="['This period', 'Before']"></app-bar-chart></div>
        <div class="rp-grid2">
          @for (block of blocks; track block.key) {
            <div class="rp-card">
              <h4 class="rp-section mt-0">{{ block.title }}</h4>
              <table class="table custom-table export" [attr.data-sheet]="block.title">
                <thead><tr><th>{{ block.col }}</th><th class="rp-right">This period</th><th class="rp-right">Before</th><th class="rp-right">Change</th></tr></thead>
                <tbody>
                  @for (x of r[block.key]; track x.name) {
                    <tr><td>{{ x.name }}</td><td class="rp-right">{{ x.amount | number:'1.2-2' }}</td><td class="rp-right">{{ x.previous | number:'1.2-2' }}</td>
                      <td class="rp-right" [class]="changeClass(x.change)">{{ change(x.change) }}</td></tr>
                  } @empty { <tr><td colspan="4" class="text-center">No sales</td></tr> }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </app-report-shell>
  `
})
export class SalesAnalysisReportComponent extends ReportPageBase {
  protected readonly report = 'Analysis';
  hours: BarPoint[] = [];
  readonly blocks = [
    { key: 'byOrderType', title: 'By order type', col: 'Order type' },
    { key: 'byCategory', title: 'By category (item sales)', col: 'Category' },
    { key: 'byItem', title: 'Top items (item sales)', col: 'Item' }
  ];

  protected override loaded(): void {
    this.hours = (this.res?.byHour || [])
      .slice().sort((a: any, b: any) => a.name.localeCompare(b.name))
      .map((h: any) => ({ label: h.name.substring(0, 2), value: h.amount, compare: h.previous }));
  }
}
