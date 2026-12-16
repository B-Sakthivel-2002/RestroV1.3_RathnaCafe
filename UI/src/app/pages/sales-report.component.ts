import {
  ChangeDetectorRef,
  Component,
  OnInit,
  TemplateRef,
  ViewChild,
} from '@angular/core';
import { QueryService } from '@appservices/query.service';
import { async, from, finalize } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { BsModalRef, BsModalService } from 'ngx-bootstrap/modal';
import { AlertService } from '@appservices/alert.service';
import { Router } from '@angular/router';
import { StateService } from '@appservices/state.service';
import { DineinService } from '@appservices/dinein.service';
import { ManagerApproval, ManagerPinComponent } from '../shared/component/manager-pin.component';
import * as XLSX from 'xlsx';

interface PostBillType {
  status: string;
  paymentmode: string;
  paidamount?: number | null;
  notes: string;
  iscomplementary: boolean;
  complementaryreason: string;
  lifecycleStatus?: string;
}

export interface IOrderTypeWise {
  ordertypeid: number;  
  ordertypename: string;  
}

export interface Order {
  orderid: number | string;
}
export interface itemWiseOrder {
  itemid: number;
  itemName: string;
  qty: number;
  amount: number;
}
@Component({
  selector: 'app-sales-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, ManagerPinComponent],
  providers: [BsModalService, AlertService],
  template: `
    <div class="wrapper">
      <div class="right-side">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">Sale Report</h2>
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
                <label class="ssb-tt">Payment Status</label>
                <select class="form-control" [(ngModel)]="post.status">
                  <option value="all" default>All</option>
                  <option value="paid">paid</option>
                  <option value="unpaid">unpaid</option>
                </select>
              </div>

              <div class="dt-bg">
                <label class="ssb-tt">Order Type</label>
                <select class="form-control" [(ngModel)]="post.orderType">
                  <option value="all">All</option>
                  @for(st of orderTypeList; track st.ordertypeid){
                    <option [value]="st.ordertypename">{{st.ordertypename}}</option>
                  }
                </select>
              </div>
              

              <button (click)="getOrderByDate()" class="btn btn-primary">
                Submit
              </button>
              <button (click)="TodayDate()" class="btn btn-outline-secondary" title="Today">
                <i class="pi pi-refresh"></i>
              </button>
              <button (click)="TodayDate()" class="btn btn-outline-secondary" title="Today">
                <i class="pi pi-calendar-clock"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="cnt">
          

          <div class="row">
            <div class="col-12">
              <div>
                <div class="ds-grd-box">
                  <div class="grd-cnt">
                    <span>Total</span>
                    <h2>{{ getTotalWithTax() | number: '1.2-2' }}</h2>
                    <div class="sm-cnt amt-grid">
                      <div>
                        <span class="sb-tt">Sub Total</span>
                        <h4 class="mn-tt">
                          {{ getTotalSubTotal() | number: '1.2-2' }}
                        </h4>
                      </div>
                      <div>
                        <span class="sb-tt">Tax</span>
                        <h4 class="mn-tt">
                          {{ getTotalTax() | number: '1.2-2' }}
                        </h4>
                      </div>
                      <div>
                        <span class="sb-tt">Discount</span>
                        <h4 class="mn-tt">
                          {{ getTotalDiscount() | number: '1.2-2' }}
                        </h4>
                      </div>
                      <div>
                        <span class="sb-tt">Extra Charges</span>
                        <h4 class="mn-tt">
                          {{ getTotalExtraCharges() | number: '1.2-2' }}
                        </h4>
                      </div>
                    </div>
                  </div>

                  @for (bl of orderTypeWise; track bl.orderTypeId) {
                    <div class="grd-cnt">
                      <span>{{ bl.ordertype }}</span>
                      <h2>
                        {{
                          bl.totalWithTax
                            ? (bl.totalWithTax | number: '1.2-2')
                            : 0.0
                        }}
                      </h2>
                      <div class="sm-cnt amt-grid">
                        <div>
                          <span class="sb-tt">Sub Total</span>
                          <h4 class="mn-tt">
                            {{ bl.subTotalAmount | number: '1.2-2' }}
                          </h4>
                        </div>
                        <div>
                          <span class="sb-tt">Tax</span>
                          <h4 class="mn-tt">
                            {{ bl.totalTax | number: '1.2-2' }}
                          </h4>
                        </div>
                        <div>
                          <span class="sb-tt">Discount</span>
                          <h4 class="mn-tt">
                            {{ bl.totalDiscount | number: '1.2-2' }}
                          </h4>
                        </div>
                        <div>
                          <span class="sb-tt">Extra Charges</span>
                          <h4 class="mn-tt">
                            {{ bl.totalExtraCharges | number: '1.2-2' }}
                          </h4>
                        </div>
                      </div>
                    </div>

                    <!-- <tr>
                              <td>{{bl.ordertype}}</td>                          
                              <td>{{bl.subTotalAmount | number:'1.2-2'}}</td>
                              <td>{{bl.totalTax | number:'1.2-2'}}</td>
                              <td>{{bl.totalWithTax | number:'1.2-2'}}</td>
                            </tr> -->
                  }
                </div>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="col-12 cs-tab">
              <ul class="nav nav-pills" role="tablist">
                <li class="nav-item" role="presentation">
                  <button
                    class="nav-link active"
                    id="bill-summary-tab"
                    data-bs-toggle="pill"
                    data-bs-target="#bill-summary"
                    type="button"
                    role="tab"
                    aria-controls="bill-summary"
                    aria-selected="true"
                  >
                    Bills
                  </button>
                </li>

                <li class="nav-item" role="presentation">
                  <button
                    class="nav-link"
                    id="summary-tab"
                    data-bs-toggle="pill"
                    data-bs-target="#summary"
                    type="button"
                    role="tab"
                    aria-controls="summary"
                    aria-selected="false"
                  >
                    Summary
                  </button>
                </li>

                <li class="nav-item" role="presentation">
                  <button
                    class="nav-link"
                    id="itemwise-tab"
                    data-bs-toggle="pill"
                    data-bs-target="#itemwise"
                    type="button"
                    role="tab"
                    aria-controls="itemwise"
                    aria-selected="false"
                  >
                    Item Wise
                  </button>
                </li>

                <li class="nav-item" role="presentation">
                  <button
                    class="nav-link"
                    id="cancelled-tab"
                    data-bs-toggle="pill"
                    data-bs-target="#cancelled-bills"
                    type="button"
                    role="tab"
                    aria-controls="cancelled-bills"
                    aria-selected="false"
                  >
                    Cancelled Bills
                    @if (cancelledBills.length) {
                      <span class="badge bg-danger ms-1">{{ cancelledBills.length }}</span>
                    }
                  </button>
                </li>
                <li>
                  <button class="btn btn-success" (click)="exportToExcel()">
                    Export to Excel
                  </button>
                </li>
                <li>
                  <!-- Summary + item-wise of the selected period to the owner's WhatsApp (numbers in API config). -->
                  <button class="btn btn-outline-success ms-2" [disabled]="sendingOwnerReport" (click)="sendOwnerReport()" title="Send this period's sales report to the owner on WhatsApp">
                    <i class="pi pi-whatsapp"></i> {{ sendingOwnerReport ? 'Opening...' : 'Send to owner' }}
                  </button>
                </li>
              </ul>
              <div class="tab-content " id="summary-content">
                <div
                  class="tab-pane fade show active"
                  id="bill-summary"
                  role="tabpanel"
                  aria-labelledby="bill-summary-tab"
                >
                  <div class="custom-table-bg">
                    <h3 class="cs-mn-tt">Bill Summary</h3>
                    <div class="fl-bg">
                      <div class="ls">
                        <label>Bill ID</label>
                        <input
                          type="text"
                          value=""
                          class="form-control"
                          [(ngModel)]="billFilter.billId"
                          (ngModelChange)="billFilterList()"
                        />
                      </div>
                       <div class="ls">
                        <label>Bill Number</label>
                        <input
                          type="text"
                          value=""
                          class="form-control"
                          [(ngModel)]="billFilter.billnumber"
                          (ngModelChange)="billFilterList()"
                        />
                      </div>
                      <div class="ls">
                        <label>Bill Status</label>
                        <select
                          class="form-select"
                          (ngModelChange)="billFilterList()"
                          [(ngModel)]="billFilter.status"
                          (change)="onChangeFilter($event)"
                        >
                          <option value="">All</option>
                          <option value="printed">Printed</option>
                          <option value="finalized">Finalized</option>
                          <option value="complementary">Complementary</option>
                        </select>
                      </div>
                      <!-- <div class="ls">
                        <label>Order Type</label>
                        <select
                          class="form-select"
                          [(ngModel)]="billFilter.orderType"
                          (ngModelChange)="billFilterList()"
                        >
                          <option value="">All</option>
                          <option value="Dine-in">Dine-in</option>
                          <option value="Takeaway">Takeaway</option>
                        </select>
                      </div> -->

                    </div>

                    <table class="table custom-table" id="billSummaryTable">
                      <thead>
                        <tr>
                          <th class="no-export">Action</th>
                          <th>Bill Id</th>
                          <th>Bill Number</th>
                          <th>Business Date</th>
                          <th>Total Amount</th>
                          <th>Bill Status</th>
                          <th>Payment Status</th>
                          <th>Order Type</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (
                          bl of pagedOrderList;
                          track bl.billid;
                          let blIndex = $index
                        ) {
                          <tr>
                            <!-- Actions first, in one row -->
                            <td class="no-export">
                              <div class="bill-actions">
                              <button
                                class="btn btn-outline-secondary" title="Print this bill again (marked REPRINT)"
                                [disabled]="printingBillId === bl.billid || bl.lifecyclestatus === 'reopened'"
                                (click)="reprintBill(bl)"
                              >
                                <i class="pi pi-print"></i>
                              </button>

                              <button
                                class="btn btn-primary" title="Update settlement"
                                (click)="
                                  openModal(
                                    settleTemplate,
                                    blIndex,
                                    'updateBill'
                                  )
                                "
                                *ngIf="bl.lifecyclestatus == 'printed'"
                              >
                                <i class="pi pi-pencil"></i>
                              </button>

                              <button
                                class="btn btn-outline-primary" title="Edit bill: change its items"
                                *ngIf="bl.canedit"
                                (click)="openBillChange(billChangeTemplate, bl, 'edit')"
                              >
                                <i class="pi pi-replay"></i>
                              </button>

                              <button
                                class="btn btn-outline-success" title="Change payment mode"
                                *ngIf="bl.canchangemode"
                                (click)="openModeChange(modeChangeTemplate, bl)"
                              >
                                <i class="pi pi-wallet"></i>
                              </button>

                              <button
                                class="btn btn-outline-danger" title="Cancel bill"
                                *ngIf="bl.cancancel"
                                (click)="openBillChange(billChangeTemplate, bl, 'cancel')"
                              >
                                <i class="pi pi-ban"></i>
                              </button>

                              <button
                                class="btn btn-primary"
                                (click)="
                                  openModal(
                                    orderFloorTemplate,
                                    blIndex,
                                    'orderView'
                                  )
                                "
                              >
                                <i class="pi pi-list-check"></i>
                              </button>

                              <button
                                class="btn btn-outline-secondary" title="More info"
                                (click)="
                                  openModal(
                                    billInfoTemplate,
                                    blIndex,
                                    'billInfo'
                                  )
                                "
                              >
                                <i class="pi pi-info-circle"></i>
                              </button>
                              </div>
                            </td>
                            <td>{{ bl.billid }}</td>
                            <td>{{ bl.billnumber }}</td>
                            <td>{{ bl.businessdate | date: 'dd-MM-yyyy' }}</td>
                            <td>{{ bl.totalamount }}</td>
                            <td class="txt-camel" [title]="billAuditText(bl)">{{ bl.lifecyclestatus }}</td>
                            <td>{{ bl.status }}</td>
                            <td>{{ bl.orders[0].orderType }}</td>
                          </tr>
                        } @empty {
                          <tr>
                            <td colspan="8" class="text-center">
                              No data found
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>

                    <div
                      class="d-flex justify-content-between align-items-center mt-3"
                    >
                      <!-- Rows per page -->
                      <div>
                        <label>Rows per page</label>
                        <select
                          class="form-select d-inline w-auto ms-2"
                          [(ngModel)]="pageSize"
                          (change)="onPageSizeChange()"
                        >
                          @for (opt of pageSizeOptions; track opt) {
                            <option [value]="opt">{{ opt }}</option>
                          }
                        </select>
                      </div>

                      <!-- Pagination buttons -->
                      <ul class="pagination mb-0">
                        <!-- PREV -->
                        <li
                          class="page-item"
                          [class.disabled]="currentPage === 1"
                        >
                          <button
                            class="page-link"
                            (click)="changePage(currentPage - 1)"
                          >
                            <
                          </button>
                        </li>

                        <!-- PAGE NUMBERS -->
                        @for (p of pages; track p) {
                          <li
                            class="page-item"
                            [class.active]="currentPage === p"
                          >
                            <button class="page-link" (click)="changePage(p)">
                              {{ p }}
                            </button>
                          </li>
                        }

                        <!-- NEXT -->
                        <li
                          class="page-item"
                          [class.disabled]="currentPage === totalPages"
                        >
                          <button
                            class="page-link"
                            (click)="changePage(currentPage + 1)"
                          >
                            >
                          </button>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>

                <div
                  class="tab-pane fade"
                  id="summary"
                  role="tabpanel"
                  aria-labelledby="summary"
                >
                  <h3 class="cs-mn-tt">Report Summary</h3>
                  <table class="table custom-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Sub Total</th>
                        <th>Tax</th>
                        <th>Discount</th>
                        <th>Extra Charges</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      <!-- Order type rows -->
                      @for (bl of orderTypeWise; track bl.orderTypeId) {
                        <tr>
                          <td>{{ bl.ordertype }}</td>
                          <td>{{ bl.subTotalAmount | number: '1.2-2' }}</td>
                          <td>{{ bl.totalTax | number: '1.2-2' }}</td>
                          <td>{{ bl.totalDiscount | number: '1.2-2' }}</td>
                          <td>{{ bl.totalExtraCharges | number: '1.2-2' }}</td>
                          <td>{{ bl.totalWithTax | number: '1.2-2' }}</td>
                        </tr>
                      } @empty {
                        <tr>
                          <td colspan="6">No data found</td>
                        </tr>
                      }

                      <!-- TOTAL -->
                      <tr>
                        <td><b>Total</b></td>
                        <td class="txt-blue">
                          <b>{{ getTotalSubTotal() | number: '1.2-2' }}</b>
                        </td>
                        <td class="txt-blue">
                          {{ getTotalTax() | number: '1.2-2' }}
                        </td>
                        <td class="txt-blue">
                          {{ getTotalDiscount() | number: '1.2-2' }}
                        </td>
                        <td class="txt-blue">
                          {{ getTotalExtraCharges() | number: '1.2-2' }}
                        </td>
                        <td class="txt-blue">
                          <b>{{ getTotalWithTax() | number: '1.2-2' }}</b>
                        </td>
                      </tr>

                      <!-- UNPAID -->
                      @if (getUnpaidTotal() > 0) {
                        <tr class="bg-black">
                          <td>Unpaid</td>
                          <td colspan="5">
                            {{ getUnpaidTotal() | number: '1.2-2' }}
                          </td>
                        </tr>
                      }

                      <!-- PAID -->
                      @if (getPaidTotal() > 0) {
                        <tr class="bg-green">
                          <td>Paid</td>
                          <td colspan="5">
                            {{ getPaidTotal() | number: '1.2-2' }}
                          </td>
                        </tr>
                      }

                      <!-- COMPLEMENTARY -->
                      @if (getComplementaryTotal() > 0) {
                        <tr class="bg-grey">
                          <td>Complementary</td>
                          <td colspan="5">
                            {{ getComplementaryTotal() | number: '1.2-2' }}
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>

                <div
                  class="tab-pane fade"
                  id="itemwise"
                  role="tabpanel"
                  aria-labelledby="itemwise"
                >
                  <h3 class="cs-mn-tt">Item Wise Report</h3>
                  <div class="row">
                    <div class="col-md-6">
                      <table class="table table-bordered table-striped custom-table">
                        <thead>
                          <tr>
                            <th>Menu Name</th>
                            <th>Quantity</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (item of leftItems; track item.itemid) {
                            <tr>
                              <td>{{ item.itemName }}</td>
                              <td>{{ item.qty }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>

                    <div class="col-md-6">
                      <table class="table table-bordered table-striped custom-table">
                        <thead>
                          <tr>
                            <th>Menu Name</th>
                            <th>Quantity</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (item of rightItems; track item.itemid) {
                            <tr>
                              <td>{{ item.itemName }}</td>
                              <td>{{ item.qty }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                <!-- Cancelled bills: listed for audit only, never counted in the totals above. -->
                <div
                  class="tab-pane fade"
                  id="cancelled-bills"
                  role="tabpanel"
                  aria-labelledby="cancelled-tab"
                >
                  <div class="custom-table-bg">
                    <h3 class="cs-mn-tt">Cancelled Bills</h3>
                    <div class="table-responsive">
                      <table class="table custom-table" id="cancelledBillsTable">
                        <thead>
                          <tr>
                            <th>Bill Id</th>
                            <th>Bill Number</th>
                            <th>Business Date</th>
                            <th>Sub Total Amount</th>
                            <th>Tax</th>
                            <th>Discount</th>
                            <th>Extra Charges</th>
                            <th>Total Amount</th>
                            <th>Order Type</th>
                            <th>Order Ids</th>
                            <th>Branch</th>
                            <th>Cancelled By</th>
                            <th>Cancelled At</th>
                            <th>Reason</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (bl of cancelledBills; track bl.billid) {
                            <tr>
                              <td>{{ bl.billid }}</td>
                              <td>{{ bl.billnumber }}</td>
                              <td>{{ bl.businessdate | date: 'dd-MM-yyyy' }}</td>
                              <td>{{ bl.subtotal }}</td>
                              <td>{{ bl.tax }}</td>
                              <td>{{ bl.discount }}</td>
                              <td>{{ bl.extraamount }}</td>
                              <td>{{ bl.totalamount }}</td>
                              <td>{{ bl.orders?.[0]?.orderType }}</td>
                              <td>{{ getOrderIds(bl.orders) }}</td>
                              <td>{{ bl.branch }}</td>
                              <td>{{ bl.cancelledby || '-' }}</td>
                              <td>{{ bl.cancelledat | date: 'dd-MM-yyyy hh:mm a' }}</td>
                              <td>{{ bl.cancelreason }}</td>
                            </tr>
                          } @empty {
                            <tr>
                              <td colspan="14" class="text-center">No cancelled bills</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <ng-template #billChangeTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">
          {{ billChange.mode === 'edit' ? 'Edit bill' : 'Cancel bill' }} {{ billChange.bill?.billnumber }}
        </h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="billChangeModalRef?.hide()"></button>
      </div>
      <div class="modal-body">
        @if (billChange.mode === 'edit' && billChange.loading) {
          <p class="mb-2 text-muted">Loading the items of this bill...</p>
        } @else if (billChange.mode === 'edit' && billChange.party) {
          <p class="mb-2">Change quantities, remove or add items. Seats and table are not touched. Tax, discount and extra charges are worked out again; the bill keeps its number and payment mode.</p>
          <div class="table-responsive">
            <table class="table table-sm align-middle mb-2">
              <thead><tr><th>Item</th><th>Order</th><th class="text-end">Price</th><th style="width:150px">Qty</th><th class="text-end">Amount</th><th></th></tr></thead>
              <tbody>
                @for (l of billChange.lines; track l.orderdetailid) {
                  <tr [class.text-muted]="!l.newQty">
                    <td [class.text-decoration-line-through]="!l.newQty">{{ l.item }}@if (l.seat) { <small class="text-muted"> · {{ l.seat }}</small> }</td>
                    <td>{{ l.ordernumber }}</td>
                    <td class="text-end">{{ l.price | number:'1.2-2' }}</td>
                    <td>
                      <div class="input-group input-group-sm">
                        <button class="btn btn-outline-secondary" type="button" (click)="stepQty(l, -1)">-</button>
                        <input type="number" class="form-control text-center" min="0" max="999" [(ngModel)]="l.newQty">
                        <button class="btn btn-outline-secondary" type="button" (click)="stepQty(l, 1)">+</button>
                      </div>
                      @if (l.newQty !== l.qty) { <small class="text-muted">was {{ l.qty }}</small> }
                    </td>
                    <td class="text-end">{{ l.price * (l.newQty || 0) | number:'1.2-2' }}</td>
                    <td><button class="btn btn-sm btn-link text-danger" type="button" title="Remove" (click)="l.newQty = 0"><i class="pi pi-trash"></i></button></td>
                  </tr>
                }
                @for (a of billChange.adds; track $index) {
                  <tr class="table-success">
                    <td>{{ a.name }} <small class="text-muted">(new)</small></td>
                    <td>-</td>
                    <td class="text-end">{{ a.price | number:'1.2-2' }}</td>
                    <td>
                      <div class="input-group input-group-sm">
                        <button class="btn btn-outline-secondary" type="button" (click)="stepQty(a, -1, 1)">-</button>
                        <input type="number" class="form-control text-center" min="1" max="999" [(ngModel)]="a.newQty">
                        <button class="btn btn-outline-secondary" type="button" (click)="stepQty(a, 1, 1)">+</button>
                      </div>
                    </td>
                    <td class="text-end">{{ a.price * (a.newQty || 0) | number:'1.2-2' }}</td>
                    <td><button class="btn btn-sm btn-link text-danger" type="button" title="Remove" (click)="billChange.adds.splice($index, 1)"><i class="pi pi-times"></i></button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="d-flex gap-2 mb-2">
            <select class="form-select form-select-sm" [(ngModel)]="billChange.addItemId">
              <option [ngValue]="null">Add an item...</option>
              @for (it of billChange.items; track it.itemid) { <option [ngValue]="it.itemid">{{ it.itemname }} ({{ it.price | number:'1.2-2' }})</option> }
            </select>
            <button type="button" class="btn btn-sm btn-outline-primary text-nowrap" [disabled]="!billChange.addItemId" (click)="addEditItem()">Add</button>
          </div>
          <div class="text-end mb-2">
            Items total: <s class="text-muted">{{ editItemsTotal(false) | number:'1.2-2' }}</s> → <b>{{ editItemsTotal(true) | number:'1.2-2' }}</b>
            <small class="text-muted">(before tax / discount; bill now {{ billChange.bill?.totalamount | number:'1.2-2' }})</small>
          </div>
        } @else {
          <p class="mb-2">
            {{ billChange.mode === 'edit'
              ? 'The orders of this bill open again on their table so items can be added, changed or removed. Settle it again to finish; the bill number stays the same.'
              : 'The bill and its orders are cancelled and left out of every sales total. This cannot be undone.' }}
          </p>
        }
        <label class="col-form-label required" for="billChangeReason">Reason</label>
        <textarea id="billChangeReason" class="form-control" rows="3" maxlength="250" [(ngModel)]="billChange.reason"></textarea>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" [ngClass]="billChange.mode === 'edit' ? 'btn-primary' : 'btn-danger'"
                [disabled]="!billChange.reason.trim() || billChange.busy || billChange.loading" (click)="confirmBillChange()">
          {{ billChange.mode === 'edit' ? (billChange.party ? 'Save changes' : 'Reopen for editing') : 'Cancel bill' }}
        </button>
        <button type="button" class="btn btn-secondary" (click)="billChangeModalRef?.hide()">Close</button>
      </div>
    </ng-template>

    <!-- Change the payment mode of a settled bill; can be done again any time, each change is logged. -->
    <ng-template #modeChangeTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">Change payment mode · {{ modeChange.bill?.billnumber }}</h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="modeChangeModalRef?.hide()"></button>
      </div>
      <div class="modal-body">
        <p class="mb-2">Bill amount <b>₹{{ modeChange.total | number:'1.2-2' }}</b> · Now: <b>{{ currentModeText(modeChange.bill) }}</b></p>
        <label class="col-form-label">New payment mode</label>
        <div class="d-flex flex-wrap gap-2 mb-2">
          @for (m of modeOptions; track m.value) {
            <button type="button" class="btn btn-sm" [ngClass]="modeChange.mode === m.value ? 'btn-primary' : 'btn-outline-primary'" (click)="pickMode(m.value)">{{ m.label }}</button>
          }
        </div>
        @if (modeSplit(modeChange.mode); as sp) {
          <div class="row g-2 mb-2">
            <div class="col-6">
              <label class="col-form-label" for="mcFirst">{{ sp[0] }} amount</label>
              <input id="mcFirst" type="number" min="0" step="any" class="form-control" [(ngModel)]="modeChange.first" />
            </div>
            <div class="col-6">
              <label class="col-form-label">{{ sp[1] }} amount</label>
              <input type="text" class="form-control" readonly [value]="modeSecond() | number:'1.2-2'" />
            </div>
          </div>
        }
        @if (modeChange.mode === 'complementary') {
          <label class="col-form-label required" for="mcComp">Complimentary reason</label>
          <input id="mcComp" class="form-control mb-2" maxlength="250" [(ngModel)]="modeChange.compReason" />
        }
        <label class="col-form-label" for="mcReason">Why the mode changes</label>
        <input id="mcReason" class="form-control" maxlength="200" [(ngModel)]="modeChange.reason" placeholder="Optional" />
        @if (modeChange.needPin) { <app-manager-pin [value]="modeChange.approval"></app-manager-pin> }
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" [disabled]="modeChange.busy || !modeChange.mode" (click)="saveModeChange()">Change mode</button>
        <button type="button" class="btn btn-secondary" (click)="modeChangeModalRef?.hide()">Close</button>
      </div>
    </ng-template>

    <ng-template #billInfoTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">
          Bill Number: {{ pagedOrderList[selectedOrderId].billnumber }}
        </h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="billInfoModalRef?.hide()"></button>
      </div>
      <div class="modal-body">
        <table class="table custom-table table-bordered spl-table">
          <tbody>
            <tr><th>Sub Total Amount</th><td>{{ pagedOrderList[selectedOrderId].subtotal }}</td></tr>
            <tr><th>Tax</th><td>{{ pagedOrderList[selectedOrderId].tax }}</td></tr>
            <tr><th>Discount</th><td>{{ pagedOrderList[selectedOrderId].discount }}</td></tr>
            <tr><th>Extra Charges</th><td>{{ pagedOrderList[selectedOrderId].extraamount }}</td></tr>
            <tr><th>Order Ids</th><td>{{ getOrderIds(pagedOrderList[selectedOrderId].orders) }}</td></tr>
            <tr><th>Branch</th><td>{{ pagedOrderList[selectedOrderId].branch }}</td></tr>
          </tbody>
        </table>
      </div>
    </ng-template>

    <ng-template #orderFloorTemplate>
      <div class="modal-header">
        <h4 class="modal-title custom-modal-title pull-left">
          Bill Id: {{ pagedOrderList[selectedOrderId].billid }}
          <span
            >Date :
            {{
              pagedOrderList[selectedOrderId].businessdate | date: 'dd-MM-yyyy'
            }}</span
          >
        </h4>
        <button
          type="button"
          class="btn-close close pull-right"
          aria-label="Close"
          (click)="orderFloorModalRef?.hide()"
        >
          <span aria-hidden="true" class="visually-hidden">&times;</span>
        </button>
      </div>
      <div class="modal-body">
        <div class="cnt-scrl">
          <!-- {{pagedOrderList[selectedOrderId]?.orders | json}}      -->
          @for (
            bl of pagedOrderList[selectedOrderId]?.orders;
            track bl.orderid;
            let ind = $index
          ) {
            <table class="table custom-table table-bordered spl-table">
              <thead>
                <tr>
                  <th colspan="4">Order No: {{ bl.orderid }}</th>
                </tr>
                <tr>
                  <th>Menu Name</th>
                  <th>Price</th>
                  <th>Qty</th>
                  <th>Sum of Price</th>
                </tr>
              </thead>
              <tbody>
                @for (
                  tl of bl?.orderDetails;
                  track tl.orderdetailid;
                  let tlind = $index
                ) {
                  <tr>
                    <td>{{ tl.name }}</td>
                    <td>({{ tl.price }})</td>
                    <td>{{ tl.qty }}</td>
                    <td>{{ tl.sumofprice }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @empty {
            No data found
          }

          <table class="table custom-table table-bordered spl-table">
            <thead>
              <tr>
                <th>Sub Total</th>
                <th>Tax</th>
                <th>Extra Amount</th>
                <th>Discount</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{{ pagedOrderList[selectedOrderId].subtotal }}</td>
                <td>{{ pagedOrderList[selectedOrderId].tax }}</td>
                <td>{{ pagedOrderList[selectedOrderId].extraamount }}</td>
                <td>{{ pagedOrderList[selectedOrderId].discount }}</td>
                <td>{{ pagedOrderList[selectedOrderId].totalamount }}</td>
              </tr>
            </tbody>
          </table>

          <table class="table custom-table table-bordered spl-table">
            <thead>
              <tr>
                <th>Paid Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{{ pagedOrderList[selectedOrderId].paidamount }}</td>
              </tr>
            </tbody>
          </table>
          @if (billAuditText(pagedOrderList[selectedOrderId])) {
            <p class="mb-0" style="white-space: pre-line">{{ billAuditText(pagedOrderList[selectedOrderId]) }}</p>
          }
        </div>
      </div>
      <div class="modal-footer"></div>
    </ng-template>

    <ng-template #settleTemplate *ngIf="postBill">
      <div class="modal-header">
        <h4 class="modal-title pull-left">
          {{ postBill.status ? 'Update Settle' : 'Settle' }}
        </h4>
        <button
          type="button"
          class="btn-close close pull-right"
          aria-label="Close"
          (click)="settleModalRef?.hide()"
        >
          <span aria-hidden="true" class="visually-hidden">&times;</span>
        </button>
      </div>
      <div class="modal-body">
        <div class="row mb3">
          <div class="col-md-6">
            <label class="col-form-label">Payment Status</label>
            <select
              class="form-select"
              [(ngModel)]="postBill.status"
              (ngModelChange)="onStatusChange($event)"
            >
              <option value="" default>Select status</option>
              <option value="paid">Paid</option>
              <option value="unpaid">Unpaid</option>
            </select>
          </div>
          <div class="col-md-6">
            <label class="col-form-label">Payment Mode</label>
            <select
              class="form-select"
              [(ngModel)]="postBill.paymentmode"
              [disabled]="postBill.status !== 'paid' ? true : false"
            >
              <option value="" default>Select payment</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="split">Split</option>
            </select>
          </div>
        </div>
        <div class="row mb3">
          <div class="col-md-6">
            <label class="col-form-label">Paid Amount</label>
            <input
              type="text"
              class="form-control"
              [(ngModel)]="postBill.paidamount"
              [disabled]="postBill.status == 'unpaid'"
            />
          </div>
          <div class="col-md-6">
            <label class="col-form-label">Notes </label>
            <textarea
              class="form-control"
              class="form-control"
              [(ngModel)]="postBill.notes"
              [disabled]="postBill.status == 'unpaid'"
            >
            </textarea>
          </div>
        </div>
        <div class="row mb3">
          <div class="col-md-6">
            <label class="col-form-label">Is It Complementary ?</label>
            <div>
              <label>
                <input
                  type="radio"
                  name="iscomplementary"
                  [value]="true"
                  [(ngModel)]="postBill.iscomplementary"
                  [disabled]="postBill.status == 'paid'"
                  (click)="
                    postBill.status = 'unpaid';
                    postBill.paymentmode = '';
                    postBill.paidamount = 0
                  "
                />
                Yes
              </label>
              <label style="margin-left: 10px;">
                <input
                  type="radio"
                  name="iscomplementary"
                  [value]="false"
                  [(ngModel)]="postBill.iscomplementary"
                  [disabled]="postBill.status == 'paid'"
                />
                No
              </label>
            </div>
          </div>
          <div class="col-md-6">
            <label class="col-form-label">Complementary Reason</label>
            <textarea
              class="form-control"
              class="form-control"
              [(ngModel)]="postBill.complementaryreason"
              [disabled]="!postBill.iscomplementary"
            >
            </textarea>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button
          type="submit"
          class="btn btn-primary"
          [disabled]="
            (postBill.status == 'paid' &&
              !(postBill.paidamount && postBill.paymentmode)) ||
            (postBill.status == 'unpaid' && !postBill.iscomplementary) ||
            postBill.status == ''
          "
          (click)="
            updateNewBill(
              pagedOrderList[selectedOrderId].billid,
              pagedOrderList[selectedOrderId].orders,
              pagedOrderList[selectedOrderId].lifecyclestatus
            )
          "
        >
          Save
        </button>
        <button
          type="button"
          class="btn btn-secondary"
          data-bs-dismiss="modal"
          (click)="settleModalRef?.hide()"
        >
          Close
        </button>
      </div>
    </ng-template>
  `,
  styles: `
    /* Bill row actions: one row, no wrapping */
    .bill-actions { display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; }
    .bill-actions .btn { margin: 0; flex: 0 0 auto; }
  `
})
export class SalesReportComponent {
orderlist: any;
  orderListSource: Array<any> = [];
  cancelledBills: Array<any> = [];
  printingBillId: number | null = null;
  orderTypeWise: Array<any> = [];
  totalEarnings: any = {
    totalAmount: '',
    billAmount: '',
  };
  selectedOrderId: number = 0;
  // pagination
  currentPage = 1;
  pageSize = 10;
  pageSizeOptions = [2, 5, 10];
  totalPages = 0;
  pagedOrderList: any[] = [];
  itemWiseOrders: Array<itemWiseOrder> = [];

  settleModalRef?: BsModalRef;

  initialPostBill: PostBillType = {
    status: '',
    paymentmode: '',
    paidamount: null,
    notes: '',
    iscomplementary: false,
    complementaryreason: '',
    lifecycleStatus: '',
  };

  postBill: PostBillType = { ...this.initialPostBill };

  post: any = {
    fromDate: this.formatDate(new Date()),
    toDate: this.formatDate(new Date()),
    status: 'all',    
    orderType: 'all'
  };

  orderFloorModalRef?: BsModalRef;
  billInfoModalRef?: BsModalRef;
  @ViewChild('settleTemplate') settleTemplate!: TemplateRef<any>;

  billFilter: any = {
    billId: '',
    billnumber: '',
    totalAmount: '',
    status: ''
  };

  orderTypeList: Array<IOrderTypeWise> = [];

  constructor(
    private activatedRoute: ActivatedRoute,
    private stateService: StateService,
    private alertService: AlertService,
    private router: Router,
    private query: QueryService,
    private changeDef: ChangeDetectorRef,
    private modalService: BsModalService,
    private dinein: DineinService,
  ) {}

  ngOnInit(): void {
    this.getOrderReport(new Date(), new Date(), 'all', 'all');
    this.getorderTypeList();

    // this.activatedRoute.data.subscribe(data => {
    //   this.dataRoles = data['dataRoles'];
    //   console.log(this.dataRoles,'this.dataRoles');
    // });
  }

  onChangeFilter(evt: any) {
    console.log(evt.target.value, 'evet');
    this.billFilter.status = evt.target.value;
    this.billFilterList();
  }

  billFilterList() {
  let localOrderList = [...this.orderListSource];


    // Bill ID
  if (this.billFilter.billId) {
    localOrderList = localOrderList.filter((x: any) =>
      x.billid?.toString().includes(this.billFilter.billId.toString())
    );
  }

  // Bill Number
  if (this.billFilter.billnumber) {
    localOrderList = localOrderList.filter((x: any) =>
      x.billnumber?.toString().includes(this.billFilter.billnumber.toString())
    );
  }

  // Total Amount
  if (this.billFilter.totalAmount) {
    localOrderList = localOrderList.filter((x: any) =>
      x.totalamount?.toString().includes(this.billFilter.totalAmount.toString())
    );
  }

  // Status
  if (this.billFilter.status) {
    localOrderList = localOrderList.filter(
      (x: any) =>
        x.lifecyclestatus?.toString() ===
        this.billFilter.status.toString()
    );
  }

  // Order Type
  if (
    this.billFilter.orderType &&
    this.billFilter.orderType !== 'all'
  ) {
    localOrderList = localOrderList.filter(
      (x: any) =>
        x.orders?.some(
          (o: any) => o.orderType === this.billFilter.orderType
        )
    );
  }

  this.orderlist = localOrderList;

  this.currentPage = 1;
  this.updatePagination();
}



  get pages(): number[] {
    return Array.from({ length: this.totalPages }, (_, i) => i + 1);
  }

  updatePagination() {
    const source = this.orderlist || [];
    this.totalPages = Math.ceil(source.length / this.pageSize);

    const start = (this.currentPage - 1) * this.pageSize;
    const end = start + this.pageSize;

    // console.log(this.pagedOrderList,'this.pagedOrderList');

    this.pagedOrderList = source.slice(start, end);
  }

  changePage(page: number) {
    if (page < 1 || page > this.totalPages) return;
    this.currentPage = page;
    this.updatePagination();
  }

  onPageSizeChange() {
    this.currentPage = 1;
    this.updatePagination();
  }

  formatDate(date: Date) {
    return date.toISOString().substring(0, 10); // YYYY-MM-DD
  }

  TodayDate() {
    console.log('1');
    this.post.fromDate = this.formatDate(new Date());
    this.post.toDate = this.formatDate(new Date());
    this.changeDef.detectChanges();
    this.getOrderByDate();
    //this.getOrderReport(this.post.formDate,this.post.toDate);
  }

  navigateOrderHistory() {
    let inputDate = new Date();
    let splitDate = inputDate.toISOString();

    this.router.navigate(['/order-histroy'], {
      queryParams: {
        date: splitDate,
        status: 'all',
      },
    });
  }

  getOrderIds(inputList: Order[]) {
    let result = inputList
      .filter((x) => x.orderid != null)
      .map((x: any) => x.orderid)
      .join(',');
    return result.toString();
  }

  // ---- Change payment mode of a settled bill (any number of times; the API logs each change) ----
  modeChangeModalRef?: BsModalRef;
  readonly modeOptions = [
    { value: 'cash', label: 'Cash' },
    { value: 'upi', label: 'UPI' },
    { value: 'card', label: 'Card' },
    { value: 'cash+upi', label: 'Cash + UPI' },
    { value: 'cash+card', label: 'Cash + Card' },
    { value: 'upi+card', label: 'UPI + Card' },
    { value: 'complementary', label: 'Complimentary' },
  ];
  modeChange = {
    bill: null as any, total: 0, mode: '', first: null as number | null, compReason: '', reason: '',
    needPin: true, approval: { approverId: null, pin: '' } as ManagerApproval, busy: false,
  };

  /** ['Cash', 'UPI'] etc. for a two-mode payment, else null. */
  modeSplit(mode: string): [string, string] | null {
    if (!/^(cash\+upi|cash\+card|upi\+card)$/.test(mode || '')) return null;
    const [a, b] = mode.split('+').map(x => (x === 'upi' ? 'UPI' : x.charAt(0).toUpperCase() + x.slice(1)));
    return [a, b];
  }

  modeSecond(): number {
    return Math.round((this.modeChange.total - (Number(this.modeChange.first) || 0)) * 100) / 100;
  }

  currentModeText(b: any): string {
    if (!b) return '';
    if (b.iscomplementary) return 'Complimentary';
    const sp = this.modeSplit((b.paymentmode || '').toLowerCase());
    if (sp && b.firstpart != null) {
      const first = Number(b.firstpart), total = Number(b.totalamount || 0);
      return `${sp[0]} ${first.toFixed(2)} + ${sp[1]} ${(total - first).toFixed(2)}`;
    }
    return this.modeOptions.find(m => m.value === (b.paymentmode || '').toLowerCase())?.label || b.paymentmode || '-';
  }

  openModeChange(template: TemplateRef<void>, bill: any): void {
    const current = (bill.paymentmode || '').toLowerCase();
    this.modeChange = {
      bill, total: Number(bill.totalamount || 0), mode: '', first: null, compReason: '', reason: '',
      needPin: true, approval: { approverId: null, pin: '' }, busy: false,
    };
    // A split bill opens on its own mode and amounts, so just the amounts can be corrected.
    if (!bill.iscomplementary && this.modeSplit(current)) this.pickMode(current, bill.firstpart);
    this.dinein.settings().subscribe({ next: (r: any) => (this.modeChange.needPin = r?.data?.pinForPaymentChange !== false) });
    this.modeChangeModalRef = this.modalService.show(template);
  }

  pickMode(mode: string, first: number | null = null): void {
    this.modeChange.mode = mode;
    this.modeChange.first = this.modeSplit(mode) ? (first != null ? Number(first) : this.modeChange.total) : null;
  }

  saveModeChange(): void {
    const mc = this.modeChange;
    const comp = mc.mode === 'complementary';
    const split = !!this.modeSplit(mc.mode);
    if (split && (mc.first == null || Number(mc.first) < 0 || Number(mc.first) > mc.total)) {
      this.alertService.showAlert('Payment mode', `Enter an amount between 0 and ${mc.total.toFixed(2)}`);
      return;
    }
    if (comp && !mc.compReason.trim()) { this.alertService.showAlert('Payment mode', 'Enter the complimentary reason'); return; }
    if (mc.needPin && !(mc.approval.approverId && mc.approval.pin)) {
      this.alertService.showAlert('Payment mode', 'Choose the manager and enter the PIN');
      return;
    }
    mc.busy = true;
    this.dinein.changePaymentMode(mc.bill.billid, {
      paymentmode: comp ? 'complementary' : mc.mode,
      firstpart: split ? Number(mc.first) : null,
      iscomplementary: comp,
      complementaryreason: comp ? mc.compReason.trim() : null,
      reason: mc.reason.trim() || null,
      approverId: mc.needPin ? mc.approval.approverId : null,
      approverPin: mc.needPin ? mc.approval.pin : null,
    }).subscribe({
      next: (res: any) => {
        this.modeChangeModalRef?.hide();
        this.alertService.showAlert('Payment mode', res?.message || 'Changed');
        this.getOrderByDate();
      },
      error: (err: any) => {
        mc.busy = false;
        this.alertService.showAlert('Payment mode', err?.error?.message || 'Could not change the payment mode');
      },
    });
  }

  // Cancel / edit (reopen) of a settled bill: the API decides when the buttons show (branch switches, open work period).
  billChangeModalRef?: BsModalRef;
  billChange: {
    mode: 'edit' | 'cancel'; bill: any; reason: string; busy: boolean;
    // Dine-in party bills: edited in place (lines, added items, menu to add from).
    loading: boolean; party: boolean; lines: any[]; adds: any[]; items: any[]; addItemId: number | null;
  } = this.emptyBillChange('cancel', null);

  private emptyBillChange(mode: 'edit' | 'cancel', bill: any) {
    return { mode, bill, reason: '', busy: false, loading: false, party: false, lines: [] as any[], adds: [] as any[], items: [] as any[], addItemId: null as number | null };
  }

  openBillChange(template: TemplateRef<void>, bill: any, mode: 'edit' | 'cancel'): void {
    this.billChange = this.emptyBillChange(mode, bill);
    if (mode === 'edit') {
      this.billChange.loading = true;
      this.query.getBillEditLines(bill.billid).subscribe({
        next: (res: any) => {
          this.billChange.loading = false;
          this.billChange.party = !!res?.partyBill;
          this.billChange.bill = { ...bill, ...(res?.bill || {}) };
          this.billChange.lines = (res?.lines || []).map((l: any) => ({ ...l, newQty: l.qty }));
          this.billChange.items = res?.items || [];
        },
        // Not loaded: the reopen flow is offered (the API refuses it for party bills with a message).
        error: () => { this.billChange.loading = false; }
      });
    }
    this.billChangeModalRef = this.modalService.show(template, { class: mode === 'edit' ? 'modal-lg' : '' });
  }

  stepQty(line: any, step: number, min = 0): void {
    line.newQty = Math.min(999, Math.max(min, (Number(line.newQty) || 0) + step));
  }

  addEditItem(): void {
    const it = this.billChange.items.find((i: any) => i.itemid === this.billChange.addItemId);
    if (!it) return;
    const same = this.billChange.adds.find((a: any) => a.itemid === it.itemid);
    if (same) this.stepQty(same, 1, 1);
    else this.billChange.adds.push({ itemid: it.itemid, name: it.itemname, price: it.price, newQty: 1 });
    this.billChange.addItemId = null;
  }

  // Item value of the bill before (false) or after (true) the edit.
  editItemsTotal(after: boolean): number {
    const lines = this.billChange.lines.reduce((s: number, l: any) => s + l.price * (after ? (Number(l.newQty) || 0) : l.qty), 0);
    return after ? lines + this.billChange.adds.reduce((s: number, a: any) => s + a.price * (Number(a.newQty) || 0), 0) : lines;
  }

  private saveBillItems(): void {
    const { bill } = this.billChange;
    const lines = this.billChange.lines
      .filter((l: any) => (Number(l.newQty) || 0) !== l.qty)
      .map((l: any) => ({ orderdetailid: l.orderdetailid, qty: Number(l.newQty) || 0 }));
    const add = this.billChange.adds
      .filter((a: any) => (Number(a.newQty) || 0) > 0)
      .map((a: any) => ({ itemid: a.itemid, qty: Number(a.newQty) }));
    if (!lines.length && !add.length) {
      this.alertService.showAlert('Edit bill', 'Nothing was changed');
      return;
    }
    this.billChange.busy = true;
    this.query.editSettledBillItems(bill.billid, { reason: this.billChange.reason.trim(), lines, add }).subscribe({
      next: (res: any) => {
        this.billChangeModalRef?.hide();
        this.alertService.showAlert('Success', res?.message || 'Bill updated');
        this.getOrderByDate();
      },
      error: (err: any) => {
        this.billChange.busy = false;
        this.alertService.showAlert('Error', err?.error?.message || 'Could not change the bill');
      },
    });
  }

  confirmBillChange(): void {
    const { mode, bill } = this.billChange;
    const reason = this.billChange.reason.trim();
    if (!reason || this.billChange.busy) return;
    if (mode === 'edit' && this.billChange.party) {
      this.saveBillItems();
      return;
    }
    this.billChange.busy = true;
    const request$ = mode === 'edit'
      ? this.query.reopenSettledBill(bill.billid, reason)
      : this.query.cancelSettledBill(bill.billid, reason);
    request$.subscribe({
      next: (res: any) => {
        this.billChangeModalRef?.hide();
        if (mode === 'edit') {
          // Straight to the order screen of the bill's table (or order type).
          const d = res.data || {};
          this.router.navigate([d.tableid ? '/order/' + d.tableid + '/' + d.floorid + '/1/' + d.tablename : '/order/0/0/' + d.ordertypeid]);
        } else {
          this.alertService.showAlert('Success', res.message || 'Bill cancelled');
          this.getOrderByDate();
        }
      },
      error: (err: any) => {
        this.billChange.busy = false;
        this.alertService.showAlert('Error', err?.error?.message || 'Could not change the bill');
      },
    });
  }

  billAuditText(bl: any): string {
    if (!bl) return '';
    const when = (d: any) => (d ? new Date(d).toLocaleString() : '');
    const lines: string[] = [];
    if (bl.reopenedat) lines.push(`Reopened by ${bl.reopenedby || '-'} on ${when(bl.reopenedat)}: ${bl.reopenreason || ''}`);
    if (bl.cancelledat) lines.push(`Cancelled by ${bl.cancelledby || '-'} on ${when(bl.cancelledat)}: ${bl.cancelreason || ''}`);
    return lines.join('\n');
  }

  openModal(
    template: TemplateRef<void>,
    blIndex: number,
    templateType: 'orderView' | 'updateBill' | 'billInfo',
  ): void {
    this.selectedOrderId = blIndex;

    switch (templateType) {
      case 'billInfo':
        this.billInfoModalRef = this.modalService.show(template);
        break;

      case 'orderView':
        this.orderFloorModalRef = this.modalService.show(template);
        break;

      case 'updateBill':
        this.settleModalRef = this.modalService.show(template);
        break;
    }
  }

  getOrderByDate() {
    let fromDate = this.post.fromDate;
    let toDate = this.post.toDate;
    let status = this.post.status;
    let orderType = this.post.orderType;
    console.log(fromDate, toDate, '--fromDate,--toDate',orderType);
    this.getOrderReport(new Date(fromDate), new Date(toDate), status, orderType);
  }

  

  getOrderReport(fromDate: Date, toDate: Date, status: any, orderType: any) {
    let convertFromDate = fromDate.toISOString().split('T')[0];
    let convertToDate = toDate.toISOString().split('T')[0];

    this.stateService.setLoadingState(true);

    console.log(convertFromDate, convertToDate, '--convert From date');

    let getObject = {
      fromDate: convertFromDate,
      toDate: convertToDate,
      status: status,
      ordertype: orderType,
    };

    this.query
      .getBillForReport(getObject)
      .pipe(
        finalize(() => {
          this.stateService.setLoadingState(false);
        }),
      )
      .subscribe({
        next: (res: any) => {
          this.totalEarnings.totalAmount = res.totalAmount;
          this.totalEarnings.subTotal = res.subtotal;
          // Cancelled bills get their own tab; the Bills tab lists the rest.
          const allBills: any[] = res.data || [];
          this.cancelledBills = allBills.filter((b: any) => b.lifecyclestatus === 'cancelled');
          const activeBills = allBills.filter((b: any) => b.lifecyclestatus !== 'cancelled');
          this.orderlist = activeBills;
          this.itemWiseOrders = res.itemWiseOrders || [];
          // this.orderDetail =
          this.orderListSource = activeBills;
          this.currentPage = 1;
          this.orderTypeWise = res.orderTypeWiseTotals;

          this.updatePagination();        
          //this.stateService.setLoadingState(false);
        },
        error: (err: any) => {
          //this.stateService.setLoadingState(false);
        },
      });
  }

  getTotalSubTotal() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.subTotalAmount || 0),
      0,
    );
  }

  getTotalTax() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.totalTax || 0),
      0,
    );
  }

  getTotalDiscount() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.totalDiscount || 0),
      0,
    );
  }

  getTotalExtraCharges() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.totalExtraCharges || 0),
      0,
    );
  }

  getTotalWithTax() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.totalWithTax || 0),
      0,
    );
  }

  getPaidTotal() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.paidAmount || 0),
      0,
    );
  }

  getUnpaidTotal() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.unpaidAmount || 0),
      0,
    );
  }

  getComplementaryTotal() {
    return (this.orderTypeWise ?? []).reduce(
      (acc, x) => acc + (x.complementaryAmount || 0),
      0,
    );
  }

  onStatusChange(newStatus: string) {
    console.log('Status changed:', newStatus);

    if (newStatus === 'paid') {
      this.postBill.lifecycleStatus = 'finalized';
      this.postBill.iscomplementary = false;
      this.postBill.complementaryreason = '';
      //  this.postBill.paidamount = this.postBill.billAmount; // auto set full payment
    }

    if (newStatus === 'unpaid') {
      this.postBill.lifecycleStatus = 'complementary';
      this.postBill.iscomplementary = true;
      this.postBill.complementaryreason = '';
      this.postBill.paidamount = 0;
    }
  }

  async updateNewBill(inputBillId: any, orders: [], billStatus: string) {
    if (billStatus == 'finalized') {
      this.settleModalRef?.hide();
      this.alertService.showAlert(
        'Notice',
        'This bill is already finalized and cannot be updated.',
      );
      return;
    }

    let updateBillObj = {
      billId: inputBillId,
      lifecycleStatus: this.postBill.lifecycleStatus,
      paidamount: this.postBill.paidamount ? this.postBill.paidamount : null,
      paymentmode: this.postBill.paymentmode ? this.postBill.paymentmode : null,
      status: this.postBill.status,
      notes: this.postBill.notes,
      iscomplementary: this.postBill.iscomplementary,
      complementaryreason: this.postBill.complementaryreason,
      orderids: orders,
    };

    this.query.updateBillList(updateBillObj).subscribe({
      next: async (res: any) => {
        this.settleModalRef?.hide();
        this.handleUpdatePost();
        if (res.status == 'Success') {
          this.alertService.showAlert(
            'Success',
            'Bill has been updated successfully',
          );
        } else {
          this.alertService.showAlert(
            'Error',
            'Bill has not updated Please try again.',
          );
        }
      },
      error: (err: any) => {
        this.settleModalRef?.hide();
        this.handleUpdatePost();
        this.alertService.showAlert('Error', err.error.message);
      },
    });
  }

  handleUpdatePost() {
    this.getOrderByDate();
    this.postBill = { ...this.initialPostBill };
  }

  get leftItems() {
    const mid = Math.ceil(this.itemWiseOrders.length / 2);
    return this.itemWiseOrders.slice(0, mid);
  }

  get rightItems() {
    const mid = Math.ceil(this.itemWiseOrders.length / 2);
    return this.itemWiseOrders.slice(mid);
  }

//   exportToPdf(): void {
//   const doc = new jsPDF();

//   doc.text('Sales Report', 14, 15);

//   autoTable(doc, {
//     startY: 25,
//     head: [['Bill No', 'Customer', 'Amount', 'Status']],
//     body: this.orderlist.map((x: any) => [
//       x.billid,
//       x.customername,
//       x.totalamount,
//       x.lifecyclestatus
//     ])
//   });

//   doc.save('SalesReport.pdf');
// }

sendingOwnerReport = false;

// Same period as the report on screen (From / To dates): the Excel is downloaded and the owner's
// WhatsApp chat opens in a new tab with the summary typed in; attach the Excel there and press Send.
sendOwnerReport() {
  // Opened now (on the click) so the browser does not block it as a popup.
  const tab = window.open('', '_blank');
  this.sendingOwnerReport = true;
  this.query.previewOwnerReport(this.post.fromDate, this.post.toDate).subscribe({
    next: (res: any) => {
      this.sendingOwnerReport = false;
      const owner = res?.data?.ownerNumbers?.[0];
      if (!owner) {
        tab?.close();
        this.alertService.showAlert('Error !', 'No owner mobile number set (WhatsAppSettings:OwnerReport:OwnerNumbers in API appsettings.json)');
        return;
      }
      this.exportToExcel();
      const url = `https://wa.me/${owner}?text=${encodeURIComponent(res?.data?.text || '')}`;
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
    },
    error: (err: any) => {
      this.sendingOwnerReport = false;
      tab?.close();
      this.alertService.showAlert('Error !', err?.error?.message || 'Could not prepare the report');
    },
  });
}

// Prints the bill again on the bill printer: the same ticket as at settle, marked REPRINT.
reprintBill(bl: any) {
  this.printingBillId = bl.billid;
  this.query.reprintBill(bl.billid).subscribe({
    next: (res: any) => {
      this.printingBillId = null;
      this.alertService.showAlert('Success', res?.message || `Bill ${bl.billnumber} sent to the printer`);
    },
    error: (err: any) => {
      this.printingBillId = null;
      this.alertService.showAlert('Error', err?.error?.message || 'Could not print the bill');
    },
  });
}

exportToExcel() {
  // The Action column (buttons) is left out of the sheet.
  const table = document.getElementById('billSummaryTable')?.cloneNode(true) as HTMLElement;
  table?.querySelectorAll('.no-export').forEach(el => el.remove());

  const worksheet = XLSX.utils.table_to_sheet(table);
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    'Sales Report'
  );

  if (this.cancelledBills.length) {
    const cancelled = document.getElementById('cancelledBillsTable');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.table_to_sheet(cancelled), 'Cancelled Bills');
  }

  XLSX.writeFile(workbook, 'SalesReport.xlsx');
}

 getorderTypeList() {
    //this.stateService.setLoadingState(true);

    this.query.getOrderTypes().subscribe({
      next: (res: any) => {
        this.orderTypeList = res.data ? res.data : [];
        console.log(res, 'res');
      },
      error: (err: any) => {},
      //complete: () => this.stateService.setLoadingState(false)
    });
  }

}
