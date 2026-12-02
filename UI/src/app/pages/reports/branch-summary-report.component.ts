import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { BarChartComponent, BarPoint } from '../../shared/component/bar-chart.component';
import { ReportPageBase } from './report-page.base';

// Head office: every branch side by side for the dates, plus what is open right now.
@Component({
  selector: 'app-branch-summary-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent, BarChartComponent],
  template: `
    <app-report-shell title="Branch Summary (HO)" fileName="BranchSummary" [branchPicker]="false" (load)="run($event)"
      hint="All branches you can see. 'Now' columns are live (occupied tables, unbilled orders).">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res; as r) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Branches</span><b>{{ r.summary.branches }}</b></div>
          <div class="rp-kpi"><span>Bills</span><b>{{ r.summary.bills }}</b></div>
          <div class="rp-kpi"><span>Net sales</span><b>{{ r.summary.net | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Discount</span><b>{{ r.summary.discount | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Tax</span><b>{{ r.summary.tax | number:'1.2-2' }}</b></div>
        </div>
        @if (r.data.length > 1) {
          <div class="rp-card mb-3"><app-bar-chart title="Net sales by branch" [points]="chart" [horizontal]="true"></app-bar-chart></div>
        }
        <table class="table custom-table export" data-sheet="Branches">
          <thead><tr>
            <th>Branch</th><th class="rp-right">Bills</th><th class="rp-right">Net Sales</th><th class="rp-right">Share %</th><th class="rp-right">Avg Bill</th>
            <th class="rp-right">Dine-in</th><th class="rp-right">Take-away</th><th class="rp-right">Delivery</th><th class="rp-right">Discount</th><th class="rp-right">Tax</th>
            <th class="rp-right">Cancelled</th><th class="rp-right">Tables busy now</th><th class="rp-right">Unbilled now</th>
          </tr></thead>
          <tbody>
            @for (b of r.data; track b.branchid) {
              <tr>
                <td>{{ b.branch }}</td><td class="rp-right">{{ b.bills }}</td><td class="rp-right">{{ b.net | number:'1.2-2' }}</td><td class="rp-right">{{ b.share }}</td>
                <td class="rp-right">{{ b.avgbill | number:'1.2-2' }}</td><td class="rp-right">{{ b.dinein | number:'1.2-2' }}</td>
                <td class="rp-right">{{ b.takeaway | number:'1.2-2' }}</td><td class="rp-right">{{ b.delivery | number:'1.2-2' }}</td>
                <td class="rp-right">{{ b.discount | number:'1.2-2' }}</td><td class="rp-right">{{ b.tax | number:'1.2-2' }}</td>
                <td class="rp-right">{{ b.cancelledbills }} ({{ b.cancelledamount | number:'1.0-0' }})</td>
                <td class="rp-right">{{ b.occupiednow }} / {{ b.tables }}</td>
                <td class="rp-right">{{ b.openorders }} ({{ b.openamount | number:'1.0-0' }})</td>
              </tr>
            } @empty { <tr><td colspan="13" class="text-center">No branches</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class BranchSummaryReportComponent extends ReportPageBase {
  protected readonly report = 'BranchSummary';
  chart: BarPoint[] = [];

  protected override loaded(): void {
    this.chart = (this.res?.data || []).map((b: any) => ({ label: b.branch, value: b.net }));
  }
}
