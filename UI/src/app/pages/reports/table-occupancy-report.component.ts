import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { BarChartComponent, BarPoint } from '../../shared/component/bar-chart.component';
import { ReportPageBase } from './report-page.base';

// How often and how long each table was used (sittings, sitting time, turnover).
@Component({
  selector: 'app-table-occupancy-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent, BarChartComponent],
  template: `
    <app-report-shell title="Occupied Table Report" fileName="TableOccupancy" (load)="run($event)"
      hint="A sitting is a party at the table (first seat taken to last seat left), or a bill taken before parties (first order to bill).">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Tables</span><b>{{ res.summary.tables }}</b></div>
          <div class="rp-kpi"><span>Occupied now</span><b>{{ res.summary.occupiedNow }}</b></div>
          <div class="rp-kpi"><span>Sittings</span><b>{{ res.summary.sittings }}</b></div>
          <div class="rp-kpi"><span>Avg sitting</span><b>{{ res.summary.avgminutes }} min</b></div>
          <div class="rp-kpi"><span>Turnover / table</span><b>{{ res.summary.turnover }}</b></div>
        </div>
        @if (hours.length) {
          <div class="rp-card mb-3"><app-bar-chart title="Sittings by start hour" [points]="hours"></app-bar-chart></div>
        }
        <table class="table custom-table export" data-sheet="Tables">
          <thead><tr>
            <th>Table</th><th>Floor</th><th class="rp-right">Seats</th><th class="rp-right">Sittings</th><th class="rp-right">Guests (seats)</th>
            <th class="rp-right">Occupied (min)</th><th class="rp-right">Avg (min)</th><th class="rp-right">Longest (min)</th><th>Now</th>
          </tr></thead>
          <tbody>
            @for (r of res.data; track r.tableid) {
              <tr>
                <td>{{ r.table }}</td><td>{{ r.floor }}</td><td class="rp-right">{{ r.seats }}</td><td class="rp-right">{{ r.sittings }}</td>
                <td class="rp-right">{{ r.guests }}</td><td class="rp-right">{{ r.occupiedminutes }}</td><td class="rp-right">{{ r.avgminutes }}</td>
                <td class="rp-right">{{ r.longestminutes }}</td>
                <td>{{ r.state }}@if (r.state === 'Occupied') { <small class="text-muted"> · {{ r.freeseats }} of {{ r.seats }} seats free</small> }</td>
              </tr>
            } @empty { <tr><td colspan="9" class="text-center">No tables</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class TableOccupancyReportComponent extends ReportPageBase {
  protected readonly report = 'TableOccupancy';
  hours: BarPoint[] = [];

  protected override loaded(): void {
    this.hours = (this.res?.byHour || []).map((h: any) => ({ label: String(h.hour).padStart(2, '0'), value: h.sittings }));
  }
}
