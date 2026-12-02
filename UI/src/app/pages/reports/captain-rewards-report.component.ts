import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { BarChartComponent, BarPoint } from '../../shared/component/bar-chart.component';
import { ReportPageBase } from './report-page.base';

// Captain-wise sales with a reward of a fixed % (API appsettings ReportSettings:CaptainRewardPercent).
@Component({
  selector: 'app-captain-rewards-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent, BarChartComponent],
  template: `
    <app-report-shell title="Captain Rewards Report" fileName="CaptainRewards" (load)="run($event)"
      hint="A party's orders count for the captain who opened it. Reward = item sales x the reward % set in the API settings.">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res; as r) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Reward rate</span><b>{{ r.summary.percent }}%</b></div>
          <div class="rp-kpi"><span>Captains</span><b>{{ r.summary.captains }}</b></div>
          <div class="rp-kpi"><span>Item sales</span><b>{{ r.summary.sales | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Total rewards</span><b>{{ r.summary.reward | number:'1.2-2' }}</b></div>
        </div>
        @if (r.data.length) {
          <div class="rp-card mb-3"><app-bar-chart title="Item sales by captain" [points]="chart" [horizontal]="true"></app-bar-chart></div>
        }
        <table class="table custom-table export" data-sheet="Captain rewards">
          <thead><tr>
            <th>Captain</th><th class="rp-right">Orders</th><th class="rp-right">Parties</th><th class="rp-right">Guests</th>
            <th class="rp-right">Item Sales</th><th class="rp-right">Avg Order</th><th class="rp-right">Reward</th>
          </tr></thead>
          <tbody>
            @for (c of r.data; track c.captainid) {
              <tr>
                <td>{{ c.captain }}</td><td class="rp-right">{{ c.orders }}</td><td class="rp-right">{{ c.parties }}</td><td class="rp-right">{{ c.guests }}</td>
                <td class="rp-right">{{ c.sales | number:'1.2-2' }}</td><td class="rp-right">{{ c.avgorder | number:'1.2-2' }}</td>
                <td class="rp-right"><b>{{ c.reward | number:'1.2-2' }}</b></td>
              </tr>
            } @empty { <tr><td colspan="7" class="text-center">No captain sales for these dates</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class CaptainRewardsReportComponent extends ReportPageBase {
  protected readonly report = 'CaptainRewards';
  chart: BarPoint[] = [];

  protected override loaded(): void {
    this.chart = (this.res?.data || []).map((c: any) => ({ label: c.captain, value: c.sales }));
  }
}
