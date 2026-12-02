import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';

// Settled bills that were cancelled: reason, who and when (they are left out of every sales total).
@Component({
  selector: 'app-cancelled-bills-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent],
  template: `
    <app-report-shell title="Cancelled Bill Report" fileName="CancelledBills" (load)="run($event)"
      hint="Settled bills cancelled from the Sales Report. They are not counted in any sales figure.">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Cancelled bills</span><b>{{ res.summary.count }}</b></div>
          <div class="rp-kpi"><span>Amount</span><b>{{ res.summary.amount | number:'1.2-2' }}</b></div>
        </div>
        <table class="table custom-table export" data-sheet="Cancelled bills">
          <thead><tr>
            <th>Bill No</th><th>Bill Date</th><th>Branch</th><th>Order Type</th><th class="rp-right">Amount</th><th>Payment</th>
            <th>Billed By</th><th>Reason</th><th>Cancelled By</th><th>Cancelled At</th>
          </tr></thead>
          <tbody>
            @for (r of res.data; track r.billid) {
              <tr>
                <td>{{ r.billnumber }}</td><td>{{ r.datetime | date:'dd-MM-yyyy hh:mm a' }}</td><td>{{ r.branch }}</td><td>{{ r.ordertype }}</td>
                <td class="rp-right">{{ r.amount | number:'1.2-2' }}</td><td>{{ r.paymentmode }}</td><td>{{ r.billedby }}</td>
                <td>{{ r.reason }}</td><td>{{ r.cancelledby }}</td><td>{{ r.cancelledat | date:'dd-MM-yyyy hh:mm a' }}</td>
              </tr>
            } @empty { <tr><td colspan="10" class="text-center">No cancelled bills for these dates</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class CancelledBillsReportComponent extends ReportPageBase {
  protected readonly report = 'CancelledBills';
}
