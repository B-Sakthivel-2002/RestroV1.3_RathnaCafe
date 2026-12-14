import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { QueryService } from '@appservices/query.service';
import { StateService } from '@appservices/state.service';
import { finalize, map } from 'rxjs';

@Component({
  selector: 'app-captain-wise-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
    <div class="wrapper">
      <div class="right-side">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">Captain Report</h2>
            <h3 class="cs-spl-tt">
              Report Date : ({{ post.fromDate | date: 'dd-MM-YYYY' }} -
              {{ post.toDate | date: 'dd-MM-YYYY' }})
            </h3>
          </div>
          <div class="btn-bg spl-bg">
            <div class="fl-spl-bg">
              <div class="dt-bg">
                <label class="ssb-tt">From Date</label>
                <input
                  type="date"
                  class="form-control"
                  [(ngModel)]="post.fromDate"
                />
              </div>
              <div class="dt-bg">
                <label class="ssb-tt">To Date</label>
                <input
                  type="date"
                  class="form-control"
                  [(ngModel)]="post.toDate"
                />
              </div>
              <div class="dt-bg">
                <label class="ssb-tt">Captain</label>
                <select class="form-control" [(ngModel)]="captainFilter">
                  <option value="">All</option>
                  @for (name of captainNames; track name) {
                    <option [value]="name">{{ name }}</option>
                  }
                </select>
              </div>

              <button (click)="getByDate()" class="btn btn-primary">
                Submit
              </button>
              <button class="btn btn-outline-secondary" title="Today" (click)="todayDate()">
                <i class="pi pi-refresh"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="cnt">
          <table class="table custom-table" id="billSummaryTable">
            <thead>
              <tr>
                <th>Id</th>
                <th>Captain Name</th>
                <th>Order Count</th>
                <th>Sales Amount</th>
              </tr>
            </thead>
            <tbody>
              @for (item of filteredList; track item.captainId) {
                <tr>
                  <td>{{item.captainId}}</td>
                  <td>{{item.captainName}}</td>
                  <td>{{item.orderCount}}</td>
                  <td>{{item.salesAmount}}</td>
                </tr>
                <!-- {{ item | json }} -->
              } @empty {
                <tr>
                  <td colspan="12" class="text-center">No data found</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
  styles: ``,
})
export class CaptainWiseReportComponent implements OnInit {
  post = {
    fromDate: this.formatDate(new Date()),
    toDate: this.formatDate(new Date()),
  };

  $reportList: any;
  reportList: any[] = [];
  captainFilter = '';

  // Captains in the loaded report, for the Captain dropdown.
  get captainNames(): string[] {
    return [...new Set(this.reportList.map(r => r.captainName).filter(n => !!n))].sort();
  }

  get filteredList(): any[] {
    return this.captainFilter ? this.reportList.filter(r => r.captainName === this.captainFilter) : this.reportList;
  }

  constructor(
    private query: QueryService,
    private stateService: StateService,
    private changeDef: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.getReportByDate(new Date(), new Date());
  }

  formatDate(date: Date) {
    return date.toISOString().substring(0, 10); // YYYY-MM-DD
  }

  todayDate() {
    this.getReportByDate(new Date(), new Date());
  }

  getByDate() {
    let fromDate = this.post.fromDate;
    let toDate = this.post.toDate;
    this.getReportByDate(new Date(fromDate), new Date(toDate));
  }

  getReportByDate(fromDate: Date, toDate: Date) {
    let convertFromDate = fromDate.toISOString().split('T')[0];
    let convertToDate = toDate.toISOString().split('T')[0];

    const getObject = {
      fromDate: convertFromDate,
      toDate: convertToDate,
    };

    this.stateService.setLoadingState(true);

    this.query
      .getCaptainWiseReport(getObject)
      .pipe(
        finalize(() => {
          this.stateService.setLoadingState(false);
        }),
      )
      .subscribe({
        next: (res: any) => {
          this.reportList = res.data || [];
          if (this.captainFilter && !this.captainNames.includes(this.captainFilter)) this.captainFilter = '';
        },
      });
  }
}
