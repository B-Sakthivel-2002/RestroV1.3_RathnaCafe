import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';

// Bills that got a discount, with the discount type and % of the bill.
@Component({
  selector: 'app-discount-bills-report',
  standalone: true,
  imports: [CommonModule, ReportShellComponent],
  template: `
    <app-report-shell title="Discount Bill Report" fileName="DiscountBills" (load)="run($event)">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res) {
        <div class="rp-kpis">
          <div class="rp-kpi"><span>Discounted bills</span><b>{{ res.summary.count }}</b></div>
          <div class="rp-kpi"><span>Discount given</span><b>{{ res.summary.discount | number:'1.2-2' }}</b></div>
          <div class="rp-kpi"><span>Of bill value</span><b>{{ res.summary.subtotal ? (res.summary.discount * 100 / res.summary.subtotal | number:'1.0-1') : 0 }}%</b></div>
        </div>
        @if (res.summary.byName.length) {
          <h4 class="rp-section">By discount</h4>
          <table class="table custom-table export" data-sheet="By discount">
            <thead><tr><th>Discount</th><th class="rp-right">Bills</th><th class="rp-right">Amount</th></tr></thead>
            <tbody>
              @for (d of res.summary.byName; track d.name) {
                <tr><td>{{ d.name }}</td><td class="rp-right">{{ d.bills }}</td><td class="rp-right">{{ d.discount | number:'1.2-2' }}</td></tr>
              }
            </tbody>
          </table>
        }
        <h4 class="rp-section">Bills</h4>
        <table class="table custom-table export" data-sheet="Discount bills">
          <thead><tr>
            <th>Bill No</th><th>Date</th><th>Branch</th><th>Order Type</th><th>Discount</th><th class="rp-right">Sub Total</th>
            <th class="rp-right">Discount</th><th class="rp-right">%</th><th class="rp-right">Total</th><th>Payment</th><th>Billed By</th>
          </tr></thead>
          <tbody>
            @for (r of res.data; track r.billid) {
              <tr>
                <td>{{ r.billnumber }}</td><td>{{ r.datetime | date:'dd-MM-yyyy hh:mm a' }}</td><td>{{ r.branch }}</td><td>{{ r.ordertype }}</td>
                <td>{{ r.discountname }}</td><td class="rp-right">{{ r.subtotal | number:'1.2-2' }}</td>
                <td class="rp-right">{{ r.discount | number:'1.2-2' }}</td><td class="rp-right">{{ r.percent }}</td>
                <td class="rp-right">{{ r.total | number:'1.2-2' }}</td><td>{{ r.paymentmode }}</td><td>{{ r.billedby }}</td>
              </tr>
            } @empty { <tr><td colspan="11" class="text-center">No discounted bills for these dates</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `
})
export class DiscountBillsReportComponent extends ReportPageBase {
  protected readonly report = 'DiscountBills';
}
