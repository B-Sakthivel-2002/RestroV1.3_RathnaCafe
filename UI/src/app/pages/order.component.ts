import {
  Component,
  ElementRef,
  input,
  OnInit,
  TemplateRef,
  ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { QueryService } from '@appservices/query.service';
import { ActivatedRoute, Router } from '@angular/router';
import {
  debounceTime,
  Observable,
  takeUntil,
  Subject,
  take,
  switchMap,
  tap,
  of,
  finalize,
  firstValueFrom,
  catchError,
  merge,
} from 'rxjs';
import { TableActionMode, TableActionsComponent } from '../shared/component/table-actions.component';
import { ChangeDetectorRef } from '@angular/core';
import { StateService } from '@appservices/state.service';
import { BsModalRef, BsModalService } from 'ngx-bootstrap/modal';
import { AlertService } from '@appservices/alert.service';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { StorageService } from '@appservices/storage.service';
import { AppSettings, isExpressStallType } from '../core/constants/Appsettings';
import { TypeaheadModule } from 'ngx-bootstrap/typeahead';
import { DineinService } from '@appservices/dinein.service';
import { LiveHubService } from '@appservices/live-hub.service';
import { WorkPeriodService } from '@appservices/work-period.service';
import { ApprovalDialogComponent, ApprovalResult } from '../shared/component/approval-dialog.component';
import { ManagerApproval, ManagerPinComponent, complimentaryPinRequired } from '../shared/component/manager-pin.component';

export interface IShortBillForReport {
  billId: number;
  totalAmount: number;
  orders: string;
}

@Component({
  selector: 'app-order',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule, TypeaheadModule, ApprovalDialogComponent, ManagerPinComponent],
  providers: [BsModalService, AlertService],
  template: `
    <div class="wrapper">
      <div class="right-side">
        <div class="order-content">
          <div class="lft">
            <div class="cnt-scrl">
              @if (typeId != 1) {
                <div class="sh-grd-bg" [class.with-view]="billView">
                  <div class="sh-grd-cnt header">
                    <span>Bill Id</span>
                    <span>Order No.</span>
                    <span>Amt</span>
                    @if (billView) { <span></span> }
                  </div>
                  @for (ot of getAllOrderlist; track ot.billId) {
                    <div class="sh-grd-cnt">
                      <span>{{ ot.billId }}</span>
                      <span>{{ ot.orders }}</span>
                      <span
                        ><b>{{ ot.totalAmount }}</b></span
                      >
                      @if (billView) {
                        <button type="button" class="view-btn" title="View items" [attr.aria-label]="'View items of bill ' + ot.billId" (click)="viewBill(ot, billItemsTemplate)">
                          <i class="pi pi-eye"></i>
                        </button>
                      }
                    </div>
                  }
                </div>
              }

              <div class="mn-list-bg">
                <!-- {{foodMenuList | json}} -->
                @for (
                  fd of foodMenuList;
                  track fd.id;
                  let customIndex = $index
                ) {
                  <div
                    class="mn-list"
                    [ngClass]="fd.flag ? 'active' : ''"
                    (click)="getSubMenuList(fd.id)"
                  >
                    <h4>{{ fd.name }}</h4>
                  </div>
                }
              </div>
              <div class="mn-ls-vw-bg flex-column">
                <div class="tt spl-inp-bg">
                  <input
                    type="text"
                    value=""
                    class="form-control"
                    [formControl]="inputSearchMenu"
                    (keydown.enter)="addByCode()"
                    placeholder="Search by name or code..."
                  />
                </div>
                <div class="mn-ls-vw">
                  <!-- {{subMenuList | json}}  -->
                  @for (sb of subMenuList; track sb.itemid) {
                    <div class="ls-vw" (click)="addOrderList(sb)">
                      @if (sb.code) { <span class="ls-vw-code">{{ sb.code }}</span> }
                      <h4>{{ sb.name }}</h4>
                      <span class="ls-vw-ft"
                        ><span class="ls-vw-price"><i class="icon pi pi-indian-rupee"></i>{{ sb.price }}</span>
                        <i class="spl-icon pi pi-plus" aria-label="Add"></i
                      ></span>
                    </div>
                  } @empty {
                    <div>No data found</div>
                  }
                </div>
              </div>
            </div>
          </div>

          <div class="rgt">
            <div class="container-bill">
              <div class="order-list grey-bg">
                <div class="ls">
                  <p class="text-left spl-bg">
                    @for (ot of orderTypeList; track ot.ordertypeid) {
                      <span *ngIf="ot.ordertypeid == typeId" style="font-weight: 700">{{
                        ot.ordertypename
                      }}</span>
                    }
                  </p>
                  <p class="spl-bg">{{ tableName }}</p>
                </div>
              </div>
              <!-- One row: customer / comments / discount, then the dine-in table actions.
                   Dine-in, take away, home delivery: customer is in the footer, KOT comments and discount are hidden. -->
              @if (!footerCustomer || (typeId == 1 && +tableId > 0 && !partyId)) {
              <div class="mini-tab bill-tools">
                @if (!footerCustomer) {
                  <button
                    class="btn btn-outline-primary"
                    [title]="customerLabel || 'Customer'"
                    (click)="openCustomer(customerTemplate)"
                    [disabled]="isPrinted"
                  >
                    <i class="pi pi-user-plus"></i>
                  </button>

                <button
                  class="btn btn-outline-primary"
                  [class.active]="miniTabOption['comments']"
                  title="KOT comments"
                  (click)="handleSelectOption('comments')"
                  [disabled]="isPrinted"
                >
                  <i class="pi pi-align-left"></i>
                </button>
                <button
                  class="btn btn-outline-primary"
                  [class.active]="miniTabOption['discount']"
                  title="Discount"
                  [disabled]="isPrinted"
                  (click)="handleSelectOption('discount')"
                >
                  %
                </button>
                }
                @if (typeId == 1 && +tableId > 0 && !partyId) {
                  <button type="button" class="btn btn-outline-secondary tool-txt" (click)="openTableAction('transfer')" title="Move this table's orders to a free table">
                    <i class="pi pi-arrow-right-arrow-left"></i> Transfer
                  </button>
                  <button type="button" class="btn btn-outline-secondary tool-txt" (click)="openTableAction('merge')" title="Join other tables to this table">
                    <i class="pi pi-objects-column"></i> Merge
                  </button>
                  <button type="button" class="btn btn-outline-secondary tool-txt" (click)="openTableAction('split')" title="Separate bills for guests at this table">
                    <i class="pi pi-clone"></i> Split bill
                  </button>
                }
              </div>
              }
              @if (partyId && party) {
                <!-- Seat flow: the seat the next items are served to (All by default). -->
                <div class="party-seats">
                  <span class="party-code" [style.background]="partyColour">{{ party.partycode }}</span>
                  <span class="party-lbl">Serve to</span>
                  <!-- One line however many seats: swipe, or turn the mouse wheel over it. -->
                  <div class="seat-strip" (wheel)="scrollSeats($event)">
                  <button type="button" class="btn btn-sm" [class.btn-primary]="partySeatId === null" [class.btn-outline-primary]="partySeatId !== null" (click)="partySeatId = null">All</button>
                  @for (s of party.seats || []; track s.seatid) {
                    <button type="button" class="btn btn-sm" [class.btn-primary]="partySeatId === s.seatid" [class.btn-outline-primary]="partySeatId !== s.seatid" (click)="partySeatId = s.seatid">{{ s.seatname }}</button>
                  }
                  </div>
                  @if (party.status === 'open') {
                    <button type="button" class="btn btn-sm btn-outline-secondary" (click)="openAddSeats(addSeatsTemplate)" title="More guests joined: add seats to this party">
                      <i class="pi pi-plus"></i> Seats
                    </button>
                  }
                </div>
              }
              @if (typeId == 1 && +tableId > 0 && splitMode && !partyId) {
                <div class="guest-tabs">
                  @for (g of guestTabs; track g.guestlabel) {
                    <button type="button" class="btn btn-sm" [class.btn-primary]="g.guestlabel === selectedGuest" [class.btn-outline-primary]="g.guestlabel !== selectedGuest" (click)="selectGuest(g.guestlabel)">
                      {{ g.guestlabel || g.customername || 'Unknown' }} &middot; {{ g.total | number:'1.0-2' }}
                      @if (g.printed) { <i class="pi pi-print" title="Bill printed"></i> }
                    </button>
                  }
                </div>
              }
            </div>

            <div class="container-bill ct-frm-bg">
              <div class="child" [class.show]="miniTabOption['comments'] && !footerCustomer">
                <div class="row">
                  <div class="col-12">
                    <div class="form-group">
                      <h4 class="sb-tt">KOT Comments</h4>
                      <textarea
                        [(ngModel)]="inputComment"
                        class="form-control"
                        rows="2"
                        placeholder="e.g. less spicy, no onion"
                        name="comment"
                      ></textarea>
                    </div>
                  </div>
                </div>
              </div>

              <div class="child" [class.show]="miniTabOption['discount'] && !footerCustomer">
                <!-- Discounts are automatic (every active discount whose range fits the bill);
                     "customize" in the Discount master lets the cashier add a typed amount on top. -->
                <h4 class="sb-tt">Applied automatically</h4>
                @if (appliedDiscounts.length) {
                  <ul class="auto-disc">
                    @for (d of appliedDiscounts; track $index) {
                      <li><span><i class="pi pi-tag"></i> {{ d.discountname }}</span><b>- {{ d.amount | number:'1.2-2' }}</b></li>
                    }
                  </ul>
                } @else {
                  <p class="text-muted small mb-2">No discount applies to this bill.</p>
                }
                @if (customDiscountIndex >= 0) {
                  <div class="form-group mt-2">
                    <h4 class="sb-tt">Extra discount amount (₹)</h4>
                    <div class="d-flex gap-2">
                      <input type="number" min="0" step="any" class="form-control" id="customDiscount"
                             [(ngModel)]="selectDiscount.value" (keyup.enter)="applyCustomDiscount()" placeholder="0" />
                      <button type="button" class="btn btn-primary btn-sm" (click)="applyCustomDiscount()">Apply</button>
                      @if (postBill.discountFlag) {
                        <button type="button" class="btn btn-outline-secondary btn-sm" (click)="clearCustomDiscount()">Remove</button>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>

            <div
              class="container-bill"
              #customPrintOut
              id="customPrintOut"
              [class.minimize]="miniTabFlag && !footerCustomer"
            >
              <div class="order-list spl-bg">
                <div class="ls hd">
                  <h2 class="text-left">Menu Name</h2>
                  <p>Quantity</p>
                  <p>T.Price</p>
                </div>
              </div>
              <!-- {{postBill.orders | json}} -->
              <div class="cnt-scrl">
                @for (
                  ls of postBill.orders;
                  track ls.orderid;
                  let ind = $index
                ) {
                  <div
                    class="order-list"
                    [ngStyle]="{
                      'background-color': ls.orderid != 0 ? 'var(--rp-surface-solid)' : 'var(--rp-highlight)',
                    }"
                  >
                    <div class="ls spl">
                      @if (ls.orderid != 0) {
                        <h2>
                          <input
                            type="checkbox"
                            [checked]="ls.flag"
                            class="check-box"
                            [disabled]="true"
                          />
                          <span
                            >Order Id. {{ ls.orderid }}
                            <b>{{ ls.status | uppercase }}</b>
                          </span>
                          <button
                            type="button"
                            class="btn btn-sm btn-link p-0 ms-2"
                            title="Reprint KOT in every kitchen"
                            (click)="reprintKot(ls.orderid)"
                          >
                            <i class="pi pi-print"></i>
                          </button>
                          @if (canEditSentOrder(ls)) {
                            @if (editDraft?.orderid === ls.orderid) {
                              <button type="button" class="btn btn-sm btn-primary ms-2" title="Save the changes to this order" [disabled]="savingDraft" (click)="saveOrderEdit()">Save</button>
                              <button type="button" class="btn btn-sm btn-outline-secondary ms-1" title="Discard the changes" [disabled]="savingDraft" (click)="cancelOrderEdit()">Discard</button>
                            } @else if (!editDraft) {
                              <button type="button" class="btn btn-sm btn-link p-0 ms-2" title="Change or remove items of this order" (click)="startOrderEdit(ls)">
                                <i class="pi pi-pencil"></i>
                              </button>
                            }
                          }
                        </h2>
                      } @else {
                        <h2>
                          <span>New Order</span>
                        </h2>
                      }
                    </div>

                    @for (
                      bl of (editDraft?.orderid === ls.orderid && ls.orderid != 0 ? editDraft.orderdetail : ls.orderdetail);
                      track bl.orderdetailid;
                      let ind = $index
                    ) {
                      <div class="ls" [attr.data-kot]="ls.orderid != 0 && typeId == 1 ? kotStage(bl) : null" [attr.title]="ls.orderid != 0 && typeId == 1 ? kotStageText(bl) : null">
                        <h2>
                          <span>{{ bl.name }} ({{ bl.price }})</span>
                          @if (itemNotes) {
                            <small class="party-line">{{ partyId ? (bl.seatname || 'All') + (bl.note ? ' · ' : '') : '' }}{{ bl.note }}
                              @if (ls.orderid == 0) {
                                <button type="button" class="note-btn" (click)="noteLine = noteLine === bl ? null : bl">{{ noteLine === bl ? 'Done' : bl.note ? 'Edit note' : '+ Note' }}</button>
                              }
                            </small>
                          }
                        </h2>
                        @if (ls.orderid != 0 && editDraft?.orderid === ls.orderid) {
                          <p>
                            <span (click)="changeDraftQty(ind, -1)" class="btn btn-outline-secondary btn-sm">-</span>{{ bl.qty }}
                            <span (click)="changeDraftQty(ind, 1)" class="btn btn-primary btn-sm">+</span>
                            <span (click)="removeDraftLine(ind)" class="btn btn-outline-danger btn-sm ms-1" title="Remove this item"><i class="pi pi-trash"></i></span>
                          </p>
                        } @else if (ls.orderid != 0) {
                          <p>{{ bl.qty }}</p>
                        } @else {
                          <p>
                            <span
                              (click)="substractOrder(ind)"
                              class="btn btn-outline-secondary btn-sm"
                              >-</span
                            >{{ bl.qty }}
                            <span
                              (click)="addOrderList(bl)"
                              class="btn btn-primary btn-sm"
                              >+</span
                            >
                          </p>
                        }
                        <p>
                          {{ bl.sumofprice }}
                          @if (partyId && ls.orderid != 0 && ls.status === 'submitted' && !isPrinted) {
                            <button type="button" class="line-cancel" title="Cancel this item (reason needed)" [attr.aria-label]="'Cancel ' + bl.name" (click)="askCancelLine(bl)">
                              <i class="pi pi-times-circle"></i>
                            </button>
                          }
                        </p>
                      </div>
                      @if (itemNotes && ls.orderid == 0 && noteLine === bl) {
                        <div class="party-note">
                          @for (n of quickNotes; track n) {
                            <button type="button" class="btn btn-sm" [class.btn-primary]="hasNote(bl, n)" [class.btn-outline-secondary]="!hasNote(bl, n)" (click)="toggleNote(bl, n)">{{ n }}</button>
                          }
                          <input class="form-control form-control-sm" placeholder="Own note" maxlength="200" [(ngModel)]="bl.note" (keyup.enter)="noteLine = null" />
                        </div>
                      }
                    }
                  </div>
                }
              </div>
              @if (cancelLine) {
                <app-approval-dialog
                  [title]="'Cancel ' + cancelLine.name"
                  [subtitle]="cancelLine.kotsent ? 'The KOT has printed: a manager approves and the kitchen gets a CANCEL KOT.' : 'Not printed in the kitchen yet.'"
                  [maxQty]="cancelLine.qty"
                  [needPin]="!!cancelLine.kotsent && pinAfterKot"
                  [error]="cancelError"
                  [busy]="cancelBusy"
                  (confirmed)="doCancelLine($event)"
                  (closed)="cancelLine = null; cancelError = ''">
                </app-approval-dialog>
              }

              <div class="price-tag">
                <div class="ls">
                  <div class="pr-lft">
                    <h4 [ngClass]="postBill.discount ? 'show' : 'hide'">
                      <span>Discount</span>
                      <span class="spl">{{ postBill.discount }} </span>
                    </h4>
                    <h4>
                      <span>Tax</span>
                      <span class="spl">{{ postBill.tax }}</span>
                    </h4>
                    <h4>
                      <span>Extra charges</span>
                      <span class="spl">{{ postBill.extraAmount }}</span>
                    </h4>

                    <h4>
                      <span>Sub Total Amount</span>
                      <span class="spl"
                        ><b>{{ postBill.subTotalAmount }}</b></span
                      >
                    </h4>
                    <h4>
                      <span>Total amount</span>
                      <span class="spl">{{ postBill.totalAmount }}</span>
                    </h4>
                  </div>
                </div>
              </div>

              <div class="btn-bg">
                <div class="row">
                  <div class="col-md-12">
                    <div class="comment-bg" *ngIf="inputCommentFlag">
                      <h4>
                        KOT Comments
                        <i
                          class="pi pi-times icon"
                          (click)="inputCommentFlag = !inputCommentFlag"
                        ></i>
                      </h4>
                      <textarea
                        [(ngModel)]="inputComment"
                        class="form-control"
                        name="comment"
                      ></textarea>
                    </div>
                    <div class="ds-btn-bg">
                      <!-- <select class="form-control" (change)="onDiscountSelect($event)" >
                            <option [value]="-1" selected>Select a discount</option>                         
                            @for(sd of discountList; track sd.discountId; let idx= $index){
                              <option [value]="idx">
                                {{ sd.discountname }}
                              </option>
                            }
                          </select> -->
                    </div>
                    <!-- (click)="setNewBill()" -->

                    @if (showSettle) {
                    <button
                      class="btn btn-primary pos-pay"
                      (click)="openSettle('settle')"
                      [disabled]="!this.isSettle || !!editDraft"
                    >
                      Settle
                    </button>
                    }
                    @if (typeId == 1) {
                      <button
                        class="btn btn-primary"
                        (click)="setNewOrder()"
                        [disabled]="!this.isKOT || isPrinted"
                      >
                        KOT
                      </button>
                    }

                    @if (typeId != 1) {
                      <button
                        (click)="openSettle('kotBill')"
                        class="btn btn-primary"
                      >
                        KOT & Print Bill
                      </button>
                    }

                    <button
                      class="btn btn-outline-secondary"
                      title="Print bill"
                      (click)="setPrintBill()"
                      [disabled]="!this.isSettle || isPrinted || !!editDraft"
                    >
                      <i class="pi pi-print"></i>
                    </button>

                    <!-- <button
                      class="btn btn-primary"
                      (click)="inputCommentFlag = !inputCommentFlag"
                      [disabled]="!this.isKOT"
                    >
                      <i class="pi pi-align-left"></i>
                    </button>
                     -->

                    <button
                      class="btn btn-outline-secondary float-end"
                      title="Save order"
                      [disabled]="!this.isKOT"
                      (click)="setLocalOrderStorage()"
                    >
                      <i class="pi pi-save"></i>
                    </button>

                    @if (footerCustomer) {
                      <!-- Right end of the footer: customer, clear party. -->
                      <div class="bill-end">
                        <button type="button" class="btn btn-outline-primary" [title]="customerLabel || 'Customer'" aria-label="Customer"
                          [disabled]="isPrinted" (click)="openCustomer(customerTemplate)">
                          <i class="pi pi-user-plus"></i>
                        </button>
                        @if (partyId && canClearParty) {
                          <button type="button" class="btn btn-outline-danger" title="Clear party (frees the seats, only until the first KOT)" aria-label="Clear party"
                            [disabled]="clearingParty" (click)="clearParty()">
                            <i class="pi pi-times-circle"></i>
                          </button>
                        }
                      </div>
                    }

                    <!-- <button
                      class="btn btn-primary"
                      (click)="openModal(discountTemplate, 'discount')"
                      [disabled]="!this.isSettle"
                    >
                      %
                    </button> -->
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- View only: the items of a bill in the list on the left. -->
    <ng-template #billItemsTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">Bill {{ viewedInfo?.billnumber || viewedBill?.billId }}</h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="billItemsModalRef?.hide()"></button>
      </div>
      <div class="modal-body">
        @if (viewedItems) {
          @if (viewedInfo; as b) {
            <table class="table table-sm mb-3">
              <tbody>
                <tr><th>Bill Id</th><td>{{ b.billid }}</td><th>Date</th><td>{{ b.datetime | date: 'dd-MM-yyyy hh:mm a' }}</td></tr>
                <tr><th>Order Type</th><td>{{ b.orderType || '-' }}</td><th>Order No</th><td>{{ b.orderNumbers || '-' }}</td></tr>
                <tr><th>Customer</th><td>{{ b.billname || '-' }}</td><th>Phone</th><td>{{ b.phone || '-' }}</td></tr>
                @if (b.address) { <tr><th>Address</th><td colspan="3">{{ b.address }}</td></tr> }
                @if (b.notes) { <tr><th>Notes</th><td colspan="3">{{ b.notes }}</td></tr> }
                <tr><th>Bill Status</th><td class="txt-camel">{{ b.lifecyclestatus || '-' }}</td><th>Payment</th><td class="txt-camel">{{ b.status || '-' }}{{ b.paymentmode ? ' (' + b.paymentmode + ')' : '' }}</td></tr>
                @if (b.iscomplementary) { <tr><th>Complimentary</th><td colspan="3">{{ b.complementaryreason || 'Yes' }}</td></tr> }
              </tbody>
            </table>
          }
          <table class="table mb-0">
            <thead><tr><th>Item</th><th class="text-end">Qty</th><th class="text-end">Price</th><th class="text-end">Amount</th></tr></thead>
            <tbody>
              @for (i of viewedItems; track i.orderdetailid) {
                <tr><td>{{ i.name }}</td><td class="text-end">{{ i.qty }}</td><td class="text-end">{{ i.price | number: '1.2-2' }}</td><td class="text-end">{{ i.amount | number: '1.2-2' }}</td></tr>
              } @empty {
                <tr><td colspan="4">No items</td></tr>
              }
            </tbody>
            @if (viewedInfo; as b) {
              <tfoot>
                <tr><td colspan="3" class="text-end">Sub Total</td><td class="text-end">{{ b.subtotal | number: '1.2-2' }}</td></tr>
                <tr><td colspan="3" class="text-end">Tax</td><td class="text-end">{{ b.tax | number: '1.2-2' }}</td></tr>
                <tr><td colspan="3" class="text-end">Discount</td><td class="text-end">{{ b.discount | number: '1.2-2' }}</td></tr>
                <tr><td colspan="3" class="text-end">Extra Charges</td><td class="text-end">{{ b.extraamount | number: '1.2-2' }}</td></tr>
                <tr><th colspan="3" class="text-end">Total</th><th class="text-end">{{ b.totalamount | number: '1.2-2' }}</th></tr>
                <tr><td colspan="3" class="text-end">Paid</td><td class="text-end">{{ b.paidamount | number: '1.2-2' }}</td></tr>
              </tfoot>
            }
          </table>
        } @else {
          <p class="text-muted mb-0">Loading...</p>
        }
      </div>
    </ng-template>

    <!-- Customer of the order: what is typed here is kept as it is typed; Done only closes the popup. -->
    <ng-template #customerTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">Customer</h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="customerModalRef?.hide()"></button>
      </div>
      <div class="modal-body">
        <div class="row mb-3">
          <div class="col-md-6">
            <label for="custName" class="col-form-label">Customer name</label>
            <input
              id="custName"
              type="text"
              class="form-control"
              maxlength="100"
              autocomplete="off"
              [(ngModel)]="selectedcustomername"
              (ngModelChange)="onCustomerNameChange($event)"
              [typeahead]="customerList"
              typeaheadOptionField="name"
              [typeaheadMinLength]="3"
              [typeaheadWaitMs]="200"
              (typeaheadOnSelect)="onCustomerSelect($event)"
              [disabled]="selectedcustomerid > 0"
              placeholder="Search customer..."
            />
            @if (selectedcustomerid > 0) {
              <small class="text-muted">Existing customer. Use Clear to enter another one.</small>
            }
          </div>
          <div class="col-md-6">
            <label for="custPhone" class="col-form-label">Phone number</label>
            <input id="custPhone" type="text" class="form-control" inputmode="tel" maxlength="15" autocomplete="off"
              [(ngModel)]="selectedcustomerphoneno" (ngModelChange)="onPhoneChange($event)" />
          </div>
        </div>
        @if (phoneMatches.length > 1) {
          <div class="mb-3">
            <label class="col-form-label">Existing customers with this number</label>
            <div class="list-group">
              @for (c of phoneMatches; track c.customerid) {
                <button type="button" class="list-group-item list-group-item-action" (click)="applyCustomer(c)">
                  {{ c.name || 'No name' }} &middot; {{ c.contactnumber }}{{ c.address ? ' · ' + c.address : '' }}
                </button>
              }
            </div>
          </div>
        }
        <label for="custAddress" class="col-form-label">Address</label>
        <textarea id="custAddress" class="form-control" rows="2" [(ngModel)]="selectedcustomeraddress"></textarea>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline-secondary" (click)="clearCustomer()">Clear</button>
        <button type="button" class="btn btn-primary" (click)="customerModalRef?.hide()">Done</button>
      </div>
    </ng-template>

    <ng-template #addSeatsTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">Add seats to {{ party?.partycode }}</h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="addSeatsModalRef?.hide()"></button>
      </div>
      <div class="modal-body add-seats">
        <p class="text-muted small mb-2">Tap the free seats the new guests sit on. The party's own tables are listed first.</p>
        @for (t of addSeatTables; track t.tableid) {
          <div class="as-table">
            <div class="as-tname">
              {{ t.tablename }}
              @if (t.own) { <span class="badge bg-primary-subtle text-primary ms-1">{{ party?.partycode }}</span> }
              <button type="button" class="btn btn-link btn-sm p-0 ms-auto" [disabled]="addSeatsBusy" (click)="addExtraChair(t)" title="All chairs taken? Add an extra chair to this table">+ Extra chair</button>
            </div>
            <div class="as-seats">
              @for (s of t.free; track s.seatid) {
                <button type="button" class="btn btn-sm" [class.btn-primary]="addSeatIds.has(s.seatid)" [class.btn-outline-primary]="!addSeatIds.has(s.seatid)" (click)="toggleAddSeat(s.seatid)">{{ s.seatname }}</button>
              } @empty {
                <span class="text-muted small">No free seats</span>
              }
            </div>
          </div>
        } @empty {
          <p class="text-muted">{{ addSeatsLoading ? 'Loading seats...' : 'No tables found.' }}</p>
        }
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline-secondary" (click)="addSeatsModalRef?.hide()">Cancel</button>
        <button type="button" class="btn btn-primary" [disabled]="!addSeatIds.size || addSeatsBusy" (click)="saveAddSeats()">
          Add {{ addSeatIds.size || '' }} seat{{ addSeatIds.size === 1 ? '' : 's' }}
        </button>
      </div>
    </ng-template>

    <ng-template #discountTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">Discount</h4>
        <button
          type="button"
          class="btn-close close pull-right"
          aria-label="Close"
          (click)="discountModalRef?.hide()"
        >
          <span aria-hidden="true" class="visually-hidden">&times;</span>
        </button>
      </div>
      <div class="modal-body">
        <div class="row mb3">
          <div class="col-md-6">
            <label for="floorname" name="floorname" class="col-form-label"
              >Select discount</label
            >
            <select
              class="form-control"
              [(ngModel)]="selectDiscount.id"
              (change)="onChangeDiscountSelect($event)"
            >
              <option [value]="-1" selected>Select a discount</option>
              @for (sd of discountList; track sd.discountid; let idx = $index) {
                <option [value]="idx">
                  {{ sd.discountname }}
                </option>
              }
            </select>
          </div>
          <div class="col-md-6">
            @if (selectDiscount.flag) {
              <input
                type="text"
                [(ngModel)]="selectDiscount.value"
                class="form-control"
                (keypress)="allowOnlyNumbers($event)"
              />
            }
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <!-- {{localDiscount.id}} -->
        <button
          type="submit"
          [disabled]="!selectDiscount.id"
          class="btn btn-primary"
          (click)="onDiscountSelect(selectDiscount.id)"
        >
          Save
        </button>
        <button
          type="button"
          class="btn btn-secondary"
          data-bs-dismiss="modal"
          (click)="discountModalRef?.hide()"
        >
          Close
        </button>
      </div>
    </ng-template>

    <!-- Settle popup, the same for dine-in, take-away and home delivery: bill-wise discount (% or flat,
         manager PIN), payment mode, cash received / balance, Free. Save closes the bill; for take-away and
         home delivery ("KOT & Print Bill") nothing is sent until Save. -->
    <ng-template #settleTemplate>
      <div class="modal-header">
        <h4 class="modal-title pull-left">
          {{ settleAction === 'kotBill' ? 'KOT & Bill' : (isPrinted ? 'Update Settle' : 'Settle') }}
        </h4>
        <button type="button" class="btn-close close pull-right" aria-label="Close" (click)="settleModalRef?.hide()"></button>
      </div>
      <div class="modal-body settle-pop">
        <table class="table table-sm sp-sum">
          <tbody>
            <tr><td>Sub total</td><td class="text-end">{{ postBill.subTotalAmount | number:'1.2-2' }}</td></tr>
            @if (postBill.tax) { <tr><td>Tax</td><td class="text-end">{{ postBill.tax | number:'1.2-2' }}</td></tr> }
            @for (d of appliedDiscounts; track $index) {
              <tr class="sp-disc"><td>{{ d.discountname }}</td><td class="text-end">- {{ d.amount | number:'1.2-2' }}</td></tr>
            }
            @if (postBill.extraAmount) { <tr><td>Extra charges</td><td class="text-end">{{ postBill.extraAmount | number:'1.2-2' }}</td></tr> }
            <tr class="sp-total"><td>To collect</td><td class="text-end">₹{{ postBill.totalAmount | number:'1.2-2' }}</td></tr>
          </tbody>
        </table>

        @if (payMode !== 'complementary') {
          <div class="sp-sec">
            <label class="sp-lbl" for="billDisc">Bill discount</label>
            <div class="sp-disc-row">
              <div class="btn-group" role="group" aria-label="Discount type">
                <button type="button" class="btn btn-sm" [ngClass]="billDiscType === 'percentage' ? 'btn-primary' : 'btn-outline-primary'" (click)="setBillDiscType('percentage')">%</button>
                <button type="button" class="btn btn-sm" [ngClass]="billDiscType === 'flat' ? 'btn-primary' : 'btn-outline-primary'" (click)="setBillDiscType('flat')">₹ Flat</button>
              </div>
              <input id="billDisc" type="number" min="0" step="any" class="form-control form-control-sm" [ngModel]="billDiscValue" (ngModelChange)="onBillDiscValue($event)"
                     [placeholder]="billDiscType === 'percentage' ? 'Discount %' : 'Discount amount'" />
            </div>
            @if (billDiscActive) { <app-manager-pin [value]="discApproval"></app-manager-pin> }
          </div>
        }

        <div class="sp-sec">
          <label class="sp-lbl">Payment mode</label>
          <div class="pay-modes" role="group" aria-label="Payment mode">
            @for (m of payModes; track m.value) {
              <button type="button" class="btn btn-sm" [class.btn-primary]="payMode === m.value" [class.btn-outline-primary]="payMode !== m.value" (click)="setPayMode(m.value)">
                <i [class]="m.icon"></i> {{ m.label }}
              </button>
            }
          </div>
        </div>

        @if (payMode === 'cash' || splitOther(payMode)) {
          <div class="row g-2">
            <div class="col-6">
              <label class="sp-lbl" for="spCash">{{ firstLabel(payMode) }}</label>
              <input id="spCash" type="number" min="0" step="any" class="form-control" [ngModel]="cashReceived" (ngModelChange)="onCashTyped(payMode, $event)" (keyup.enter)="saveSettlePopup()" />
            </div>
            @if (splitOther(payMode)) {
              <div class="col-6">
                <label class="sp-lbl" for="spOther">{{ splitOther(payMode) }} amount</label>
                <input id="spOther" type="number" min="0" step="any" class="form-control" [ngModel]="otherPaid" (ngModelChange)="onOtherTyped($event)" />
              </div>
            }
          </div>
          @if (balanceFor(payMode); as b) {
            <div class="pay-balance mt-2" [class.short]="b.value < 0">{{ balanceText(b.value, payMode) }}</div>
          }
        } @else if (payMode === 'complementary') {
          <label class="sp-lbl" for="spComp">Reason for free bill *</label>
          <input id="spComp" type="text" maxlength="200" class="form-control" [(ngModel)]="compReason" />
          @if (compPin) { <app-manager-pin [value]="compApproval"></app-manager-pin> }
        } @else {
          <label class="sp-lbl" for="spRef">{{ payMode === 'card' ? 'Card ref / last 4' : 'UPI ref no.' }} (optional)</label>
          <input id="spRef" type="text" maxlength="40" class="form-control" [(ngModel)]="payRef" />
        }

        <label class="sp-lbl" for="spNotes">Notes (optional)</label>
        <input id="spNotes" type="text" maxlength="200" class="form-control" [(ngModel)]="payNotes" />
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" [disabled]="settleBusy" (click)="saveSettlePopup()">
          {{ settleAction === 'kotBill' ? 'Save, KOT & Close Bill' : 'Save & Close Bill' }}
        </button>
        <button type="button" class="btn btn-secondary" (click)="settleModalRef?.hide()">Cancel</button>
      </div>
    </ng-template>
  `,
  styles: `
    .guest-tabs { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 10px; }
    /* Customer, comments, discount, transfer, merge and split bill on one line. */
    .bill-tools { display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; overflow-x: auto; }
    .bill-tools .btn { margin: 0; flex: 0 0 auto; white-space: nowrap; }
    .with-view .sh-grd-cnt { grid-template-columns: 34px minmax(0, 1fr) 52px 22px; gap: 6px; }
    .with-view .sh-grd-cnt.header span { white-space: normal; }
    .view-btn { border: 0; background: none; padding: 0; color: var(--rp-primary); }
    .bill-end { display: flex; gap: 8px; margin-left: auto; }
    .bill-tools .tool-txt { padding: 4px 10px; font-size: var(--rp-fs-sm); }
    .pay-modes { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
    .pay-modes .btn { padding: 4px 10px; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }
    /* Settle popup */
    .settle-pop .sp-sum { margin-bottom: 10px; }
    .settle-pop .sp-sum td { padding: 2px 4px; border: 0; }
    .settle-pop .sp-disc td { color: var(--rp-success); }
    .settle-pop .sp-total td { font-size: 1.2rem; font-weight: 700; border-top: 1px solid var(--rp-border); padding-top: 6px; }
    .settle-pop .sp-sec { margin-bottom: 10px; }
    .settle-pop .sp-lbl { display: block; font-size: var(--rp-fs-sm); font-weight: 600; margin: 8px 0 4px; }
    .settle-pop .sp-disc-row { display: flex; gap: 8px; align-items: center; }
    .settle-pop .sp-disc-row .form-control { max-width: 180px; }
    .settle-pop .pay-modes .btn { margin: 0; }
    /* Balance to hand back (green) or amount still short (red), highlighted so the cashier sees it. */
    .pay-balance { font-weight: 700; color: var(--rp-success); background: color-mix(in srgb, var(--rp-success) 14%, transparent); border: 1px solid var(--rp-success); border-radius: 6px; padding: 3px 10px; white-space: nowrap; }
    .pay-balance { display: inline-block; font-size: 1.15rem; padding: 6px 14px; }
    .pay-balance.short { color: var(--rp-danger); border-color: var(--rp-danger); background: color-mix(in srgb, var(--rp-danger) 12%, transparent); }
    .ls[data-kot] { box-shadow: inset 4px 0 0 var(--kot-c); }
    .ls[data-kot='kitchen'] { --kot-c: var(--rp-seat-ordered); }
    .ls[data-kot='ready'] { --kot-c: var(--rp-seat-ready); }
    .ls[data-kot='served'] { --kot-c: var(--rp-seat-served); }
    .line-cancel { border: 0; background: none; padding: 0 0 0 6px; color: var(--rp-danger); line-height: 1; vertical-align: middle; }
    /* Same band as the tool row above (.mini-tab): same left edge, background and divider. */
    .auto-disc { list-style: none; margin: 0 0 4px; padding: 0; }
    .auto-disc li { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; border-bottom: 1px dashed var(--rp-border); font-size: var(--rp-fs-sm); }
    .auto-disc li:last-child { border-bottom: 0; }
    .auto-disc li b { color: var(--rp-success, #16a34a); }
    .seat-strip { display: flex; gap: 6px; flex: 1 1 0; min-width: 0; overflow-x: auto; scrollbar-width: thin; padding: 2px 0; }
    .party-seats > *, .seat-strip .btn { flex-shrink: 0; white-space: nowrap; }
    .party-seats { display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; padding: 4px 14px; background: var(--rp-surface); border-bottom: 1px solid var(--rp-border); }
    .add-seats .as-table { padding: 8px 0; border-bottom: 1px dashed var(--rp-border); }
    .add-seats .as-table:last-child { border-bottom: 0; }
    .add-seats .as-tname { display: flex; align-items: center; gap: 4px; font-weight: 600; margin-bottom: 6px; }
    .add-seats .as-seats { display: flex; flex-wrap: wrap; gap: 6px; }
    .add-seats .as-seats .btn { min-width: 48px; font-weight: 600; }
    .party-seats .btn { margin: 0; min-width: 44px; padding: 3px 10px; font-size: var(--rp-fs-sm); font-weight: 600; }
    .party-code { color: var(--rp-on-primary); background: var(--rp-primary); font-weight: 700; font-size: var(--rp-fs-sm); border-radius: var(--rp-radius); padding: 4px 10px; line-height: 1.2; }
    .party-lbl { font-size: var(--rp-fs-xs); color: var(--rp-text-muted); margin: 0 2px 0 4px; }
    /* No rate column: the rate is in braces after the item name, which takes its width. */
    #customPrintOut .order-list .ls:not(.spl) h2 { width: 56%; }
    .party-line { margin-left: 8px; font-size: var(--rp-fs-xs); color: var(--rp-text-muted); font-weight: 400; }
    /* Item note: closed by default (one "+ Note" link per new item); opened for one item at a time. */
    .note-btn { white-space: nowrap; border: 0; background: none; padding: 0 0 0 6px; color: var(--rp-primary); font-size: var(--rp-fs-xs); font-weight: 600; }
    .party-note { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 0 10px 6px; }
    .party-note .btn { padding: 0 7px; font-size: var(--rp-fs-xs); line-height: 1.6; }
    .party-note .form-control { flex: 1 1 120px; min-width: 0; height: 26px; padding: 0 8px; font-size: var(--rp-fs-xs); }
  `,
})
export class OrderComponent implements OnInit {
  constructor(
    private router: Router,
    private modalService: BsModalService,
    private orderLocalStorage: StorageService,
    private alertService: AlertService,
    private stateService: StateService,
    private query: QueryService,
    private activeRoute: ActivatedRoute,
    private changeDetectRef: ChangeDetectorRef,
    private dinein: DineinService,
    private hub: LiveHubService,
    private wp: WorkPeriodService,
  ) {}

  // ---- Dine-in: KOT status of each sent item, shown as a coloured strip at the start of its row.
  // Same colours as the seat board: in the kitchen, ready (not served), served.
  kotStage(line: any): string {
    const s = String(line?.kotStatus || '').toLowerCase();
    return s === 'readytoserve' ? 'ready' : s === 'submitted' ? 'served' : 'kitchen';
  }

  kotStageText(line: any): string {
    return { kitchen: 'KOT: in the kitchen', ready: 'KOT: ready, not served yet', served: 'KOT: served' }[this.kotStage(line)] || '';
  }

  // Live (SignalR OrderUpdated): only the KOT status of the sent items is refreshed, so items being added are kept.
  private refreshKotStatus(): void {
    if (this.typeId != 1 || (!this.partyId && !this.tableId)) return;
    const req = this.partyId
      ? this.dinein.partyOrders(this.partyId)
      : this.query.getOrderByTableId(this.tableId, this.splitMode ? this.selectedGuest : undefined);
    req.subscribe({
      next: (res: any) => {
        const status = new Map<number, string>();
        for (const o of res?.data || []) for (const d of o.orderdetail || []) status.set(d.orderdetailid, d.kotStatus);
        for (const o of this.postBill?.orders || []) {
          if (!o.orderid) continue;
          for (const d of o.orderdetail || []) if (status.has(d.orderdetailid)) d.kotStatus = status.get(d.orderdetailid);
        }
      },
      error: () => {},
    });
  }

  // ---- Dine-in seat flow: this screen bills a PARTY (route party/:partyId) instead of a table. ----
  // Ordering, totals (BillCalculator), discount, print bill and settle are the same as for a table.
  partyId = 0;
  party: any = null;
  // Seat the next items are served to; null = All.
  partySeatId: number | null = null;
  quickNotes: string[] = [];
  pinAfterKot = true;
  // New item whose note chips are open (only one at a time, to keep the bill list short).
  noteLine: any = null;
  cancelLine: any = null;
  cancelError = '';
  cancelBusy = false;

  // Same colour as the party's seats on the seat board: its stage, red once it is being billed.
  get partyColour(): string {
    if (this.party?.status !== 'open') return 'var(--rp-danger)';
    const stage = ['ordered', 'ready', 'served'].includes(this.party.stage) ? this.party.stage : 'seated';
    return `var(--rp-seat-${stage})`;
  }

  // Live: only the stage / status behind the colour, so nothing being typed is touched.
  private refreshPartyStage(): void {
    if (!this.partyId) return;
    this.dinein.party(this.partyId).subscribe({
      next: (r: any) => {
        const p = r?.data?.party;
        if (!p || p.status === 'closed' || p.partyid !== this.party?.partyid) return;
        this.party.stage = p.stage;
        this.party.status = p.status;
      },
      error: () => {},
    });
  }

  // Item-wise kitchen notes ("+ Note"): party orders, take away (2) and home delivery (3).
  get itemNotes(): boolean {
    return !!this.partyId || this.typeId == 2 || this.typeId == 3;
  }

  private loadNoteSettings(): void {
    this.dinein.settings().subscribe({
      next: (r: any) => { this.quickNotes = r?.data?.quickNotes || []; this.pinAfterKot = r?.data?.pinAfterKot !== false; },
      error: () => {}, // own notes can still be typed
    });
  }

  private loadParty(): void {
    this.loadNoteSettings();
    this.dinein.party(this.partyId).subscribe({
      next: (r: any) => {
        this.party = r?.data?.party;
        if (!this.party || this.party.status === 'closed') {
          this.router.navigate(['/dinein']);
          return;
        }
        // The party's first table stands in for "the table" (KOT, local draft, old screens).
        this.tableId = this.party.tableids?.[0] ?? 0;
        this.tableName = this.party.partycode + (this.party.tables ? ' · ' + this.party.tables : '') + ' · ' + this.party.people + ' people';
        if (this.partySeatId && !(this.party.seats || []).some((s: any) => s.seatid === this.partySeatId)) this.partySeatId = null;
        this.partyCustomer = r.data.customer || null;
        this.prefillPartyCustomer();
        this.changeDetectRef.detectChanges();
      },
      error: () => this.router.navigate(['/dinein']),
    });
  }

  // The name / phone given on the seat board (or by the waitlist token) start the order.
  // Once only, so a customer removed on this screen does not come back after each KOT.
  private partyCustomer: any = null;
  private customerFilledFor = 0;
  private prefillPartyCustomer(): void {
    const p = this.party;
    if (!p || p.partyid !== this.partyId || this.customerFilledFor === this.partyId) return;
    this.customerFilledFor = this.partyId;
    if (this.selectedcustomerid > 0 || this.selectedcustomername?.trim() || this.selectedcustomerphoneno) return;
    if (this.partyCustomer) {
      this.applyCustomer(this.partyCustomer);
    } else if (p.customername || p.phone) {
      this.selectedcustomername = p.customername || '';
      this.selectedcustomerphoneno = p.phone || null;
      this.onPhoneChange(p.phone); // an existing customer with this number is picked up
    }
  }

  // ---- Add seats: more guests of the same party sit down after it was created ----
  addSeatsModalRef?: BsModalRef;
  addSeatTables: any[] = [];
  addSeatIds = new Set<number>();
  addSeatsLoading = false;
  addSeatsBusy = false;

  openAddSeats(template: TemplateRef<void>): void {
    this.addSeatIds = new Set();
    this.addSeatTables = [];
    this.addSeatsModalRef = this.modalService.show(template, { class: 'modal-lg' });
    this.loadAddSeatTables();
  }

  private loadAddSeatTables(): void {
    this.addSeatsLoading = true;
    this.dinein.board(true).subscribe({
      next: (r: any) => {
        this.addSeatsLoading = false;
        const own: number[] = this.party?.tableids || [];
        this.addSeatTables = (r?.data?.tables || [])
          .map((t: any) => ({ ...t, own: own.includes(t.tableid), free: (t.seats || []).filter((s: any) => !s.partyid) }))
          .filter((t: any) => t.own || t.free.length)
          .sort((a: any, b: any) => Number(b.own) - Number(a.own));
        // Seats taken meanwhile drop out of the selection.
        const free = new Set(this.addSeatTables.flatMap((t: any) => t.free.map((s: any) => s.seatid)));
        this.addSeatIds.forEach((id) => { if (!free.has(id)) this.addSeatIds.delete(id); });
        this.changeDetectRef.detectChanges();
      },
      error: (e: any) => {
        this.addSeatsLoading = false;
        this.alertService.showAlert('Error', e?.error?.message || 'Could not load the seats');
      },
    });
  }

  toggleAddSeat(id: number): void {
    this.addSeatIds.has(id) ? this.addSeatIds.delete(id) : this.addSeatIds.add(id);
  }

  // Extra chair beyond the table's capacity: created free, then picked for this party.
  addExtraChair(t: any): void {
    this.addSeatsBusy = true;
    this.dinein.addTempSeat(t.tableid).subscribe({
      next: (r: any) => {
        this.addSeatsBusy = false;
        if (r?.data?.seatid) this.addSeatIds.add(r.data.seatid);
        this.loadAddSeatTables();
      },
      error: (e: any) => {
        this.addSeatsBusy = false;
        this.alertService.showAlert('Error', e?.error?.message || 'Could not add an extra chair');
      },
    });
  }

  saveAddSeats(): void {
    if (!this.addSeatIds.size || this.addSeatsBusy) return;
    this.addSeatsBusy = true;
    this.dinein.addSeats(this.partyId, Array.from(this.addSeatIds)).subscribe({
      next: (r: any) => {
        this.addSeatsBusy = false;
        if (r?.status && r.status !== 'Success') {
          this.alertService.showAlert('Error', r.message || 'The seats could not be added');
          this.loadAddSeatTables();
          return;
        }
        this.addSeatsModalRef?.hide();
        this.loadParty(); // new seats appear under "Serve to", people count goes up
        this.alertService.showAlert('Success', r?.message || 'Seats added');
      },
      error: (e: any) => {
        this.addSeatsBusy = false;
        this.alertService.showAlert('Error', e?.error?.message || 'The seats could not be added');
        this.loadAddSeatTables();
      },
    });
  }

  // Clear party: a party created by mistake can be removed until its first KOT is sent.
  clearingParty = false;
  get canClearParty(): boolean {
    return !!this.party && this.party.status === 'open' && !this.party.orders
      && !(this.postBill.orders || []).some((o: any) => o.orderid);
  }

  clearParty(): void {
    const code = this.party?.partycode;
    this.alertService.showAlert('Clear party', `Clear ${code}? Its seats are freed and any items not sent yet are discarded.`, () => {
      this.clearingParty = true;
      this.dinein.closeParty(this.partyId).subscribe({
        next: (r: any) => {
          this.clearingParty = false;
          if (r?.status && r.status !== 'Success') {
            this.alertService.showAlert('Error', r.message || 'The party could not be cleared');
            return;
          }
          this.orderLocalStorage.setOrderDetail(this.localOrderSlot(), false);
          this.postBill.orders = [];
          this.router.navigate(['/dinein']);
        },
        error: (e: any) => {
          this.clearingParty = false;
          this.alertService.showAlert('Error', e?.error?.message || 'The party could not be cleared');
        },
      });
    });
  }

  private seatNameOf(id: number | null): string {
    return id ? (this.party?.seats || []).find((s: any) => s.seatid === id)?.seatname || '' : 'All';
  }

  // Mouse wheel moves the seat strip sideways (touch screens swipe it).
  scrollSeats(ev: WheelEvent): void {
    const el = ev.currentTarget as HTMLElement;
    if (el.scrollWidth <= el.clientWidth || !ev.deltaY) return;
    ev.preventDefault();
    el.scrollLeft += ev.deltaY;
  }

  hasNote(line: any, n: string): boolean {
    return String(line.note || '').split(',').map((x: string) => x.trim()).includes(n);
  }

  toggleNote(line: any, n: string): void {
    const parts = String(line.note || '').split(',').map((x: string) => x.trim()).filter(Boolean);
    line.note = (parts.includes(n) ? parts.filter((x: string) => x !== n) : [...parts, n]).join(', ');
  }

  askCancelLine(line: any): void {
    this.cancelError = '';
    this.cancelLine = line;
  }

  doCancelLine(r: ApprovalResult): void {
    this.cancelBusy = true;
    this.dinein.cancelLine({ orderDetailId: this.cancelLine.orderdetailid, qty: r.qty, reasonId: r.reasonId, note: r.note, approverId: r.approverId, approverPin: r.approverPin })
      .subscribe({
        next: (res: any) => {
          this.cancelBusy = false;
          this.cancelLine = null;
          this.alertService.showAlert('Success', res?.message || 'Item cancelled');
          this.getOrderByTable(this.tableId, this.typeId);
        },
        error: (e: any) => { this.cancelBusy = false; this.cancelError = e?.error?.message || 'Could not cancel'; },
      });
  }

  // Split bill: one tab per guest with open orders; the screen shows and bills one guest at a time.
  guestTabs: any[] = [];
  selectedGuest: string | null = null;
  get splitMode(): boolean {
    return this.guestTabs.length > 1 || (this.guestTabs.length === 1 && this.guestTabs[0].guestlabel != null);
  }

  tableId!: Number;
  floorId!: Number;
  //tableid!:Number;
  typeId!: Number;
  tableName!: String;
  customerList: any = [];
  selectedcustomerid: any = 0;
  selectedcustomername: string = '';
  selectedcustomerphoneno: any = null;
  selectedcustomeraddress: string = '';
  selectedcustomeremail: string = '';
  // More than one existing customer has the typed / token phone number: the user picks one.
  phoneMatches: any[] = [];
  private phoneLookup$ = new Subject<string>();
  private calc$ = new Subject<void>();
  branchHasStall = false;
  // Amounts the API returned with the saved orders on screen.
  private savedTotals: any = null;
  private lockedCustomerPhone: any = null;
  selectedwaiterid: any = 0;
  selectedordertypeid: any = 1;
  waiterList: any = [];
  foodMenuList: any = [];
  allFoodMenuList: any = [];
  subMenuList: any = [];
  inputTax: any = 5;
  inputDiscount: any = [];
  discountList: any = [];
  extraList: any = [];
  taxList: any = [];
  orderTypeList: any = [];
  getAllOrderlist: IShortBillForReport[] = [];
  isPrinted: boolean = false;
  updateBillId: any = -1;
  isSettle: boolean = false;
  isKOT: boolean = false;
  inputSearchMenu = new FormControl('');
  inputComment: any = '';
  inputCommentFlag: boolean = false;
  selectDiscount: any = {
    id: -1,
    value: 0,
    flag: '',
  };
  @ViewChild('settleTemplate') settleTemplate!: TemplateRef<any>;

  allowOnlyNumbers(event: KeyboardEvent) {
    const charCode = event.which ? event.which : event.keyCode;
    if (charCode < 48 || charCode > 57) {
      event.preventDefault();
    }
  }

  miniTabFlag: boolean = false;

  miniTabOption: { [key: string]: boolean } = {
    comments: false,
    discount: false,
  };

  discountModalRef?: BsModalRef;
  settleModalRef?: BsModalRef;

  private defaultPostBill = {
    orders: [],
    lifecycleStatus: 'finalized',
    totalAmount: 0,
    billAmount: 0,
    tax: 0,
    subTotalAmount: 0,
    taxList: [],
    discountList: [],
    discountid: [],
    extraList: [],
    extraAmount: 0,
    discount: 0,
    discountType: '',
    discountIndex: 0,
    discountFlag: false,
    notes: '',
    paidamount: '',
    paymentmode: 'cash',
    status: 'paid',
    iscomplementary: false,
    complementaryreason: '',
  };

  postBill: any = { ...this.defaultPostBill };

  destroy$ = new Subject<void>();

  colorList: string[] = [
    '#0f766e',
    '#c2410c',
    '#6d28d9',
    '#4361ee',
    '#be185d',
    '#1e3a8a',
    '#b45309',
    '#7e22ce',
    '#0369a1',
    '#475569',
    '#15803d',
    '#9f1239',
  ];

  foodMenuSearchList: any = [];

  @ViewChild('customPrintOut') customPrintOut!: ElementRef;

  openModal(template: TemplateRef<void>, type: 'discount' | 'settle') {
    if (!template) {
      console.error('TemplateRef is undefined');
      return;
    }

    const modalRef = this.modalService.show(template);

    if (type === 'discount') {
      this.discountModalRef = modalRef;
    } else if (type === 'settle') {
      this.settleModalRef = modalRef;
      this.compApproval = { approverId: null, pin: '' };
      complimentaryPinRequired(this.dinein).subscribe({ next: (v) => (this.compPin = v) });
    }
  }

  // Complimentary bills need a manager's PIN (checked here first, then again by the API).
  compPin = true;
  compApproval: ManagerApproval = { approverId: null, pin: '' };

  // ---- Settle popup (dine-in, take-away, home delivery) ----
  /** 'settle': settle the bill on screen; 'kotBill': take-away / delivery, send the KOT and close the bill on Save. */
  settleAction: 'settle' | 'kotBill' = 'settle';
  settleBusy = false;
  private settleSaved = false;
  payNotes = '';
  /** Bill-wise discount: % of the bill amount (after tax) or a flat amount; needs a manager's PIN. */
  billDiscType: 'percentage' | 'flat' = 'percentage';
  billDiscValue: number | null = null;
  /** True once the cashier types a discount; until then an existing bill keeps its own discount. */
  private billDiscTouched = false;
  discApproval: ManagerApproval = { approverId: null, pin: '' };

  get billDiscActive(): boolean {
    return this.payMode !== 'complementary' && (Number(this.billDiscValue) || 0) > 0;
  }

  openSettle(action: 'settle' | 'kotBill'): void {
    if (action === 'kotBill') {
      // Same check as sending the order: the last order must be new and have items.
      const last = this.postBill.orders[this.postBill.orders.length - 1];
      if (!last || last.orderid || !(last.orderdetail || []).length) {
        this.alertService.showAlert('Failed', 'Please select items to add to the order');
        return;
      }
    }
    this.settleAction = action;
    this.settleSaved = false;
    this.settleBusy = false;
    this.setPayMode('cash');
    this.payNotes = '';
    this.billDiscType = 'percentage';
    this.billDiscValue = null;
    this.billDiscTouched = false;
    this.discApproval = { approverId: null, pin: '' };
    this.compApproval = { approverId: null, pin: '' };
    complimentaryPinRequired(this.dinein).subscribe({ next: (v) => (this.compPin = v) });
    this.calculatetotalprice();
    this.settleModalRef = this.modalService.show(this.settleTemplate, { ignoreBackdropClick: true });
    // Closed without saving: the discount typed in the popup is dropped again.
    this.settleModalRef.onHidden?.subscribe(() => {
      if (!this.settleSaved && this.billDiscTouched) {
        this.billDiscValue = null;
        this.billDiscTouched = false;
        this.calculatetotalprice();
      }
    });
  }

  setBillDiscType(type: 'percentage' | 'flat'): void {
    this.billDiscType = type;
    if (this.billDiscValue != null) this.onBillDiscValue(this.billDiscValue);
  }

  onBillDiscValue(v: any): void {
    this.billDiscValue = v === '' || v === null || isNaN(Number(v)) ? null : Number(v);
    this.billDiscTouched = true;
    this.calculatetotalprice();
  }

  /** Discount sent with the bill: nothing (keep the bill's own) until the cashier types one; 0 removes it. */
  private billDiscBody(): { billdiscounttype: string | null; billdiscountvalue: number | null } {
    if (!this.billDiscTouched) return { billdiscounttype: null, billdiscountvalue: null };
    if (this.postBill.iscomplementary) return { billdiscounttype: null, billdiscountvalue: 0 };
    return { billdiscounttype: this.billDiscType, billdiscountvalue: Number(this.billDiscValue) || 0 };
  }

  // Checks discount and payment, then (with the manager's PIN checked first) closes the bill.
  saveSettlePopup(): void {
    if (this.settleBusy) return;
    const close = () => {
      const typed = this.payNotes.trim();
      if (typed) this.postBill.notes = this.postBill.notes ? `${this.postBill.notes} | ${typed}` : typed;
      this.settleSaved = true;
      this.settleBusy = true;
      this.settleModalRef?.hide();
      if (this.settleAction === 'kotBill') this.createBillDirectly();
      else this.updateBillId > 0 ? this.updateNewBill(this.updateBillId) : this.setNewBill();
    };
    if (!this.billDiscActive) { this.payInline(close); return; }
    const value = Number(this.billDiscValue);
    if (this.billDiscType === 'percentage' && value > 100) {
      this.alertService.showAlert('Discount', 'The discount cannot be more than 100%');
      return;
    }
    if (!this.discApproval.approverId || !this.discApproval.pin) {
      this.alertService.showAlert('Discount', 'A discount needs a manager: choose the manager and enter the PIN');
      return;
    }
    this.settleBusy = true;
    this.dinein.verifyPin(this.discApproval.approverId, this.discApproval.pin).subscribe({
      next: () => { this.settleBusy = false; this.payInline(close); },
      error: (e: any) => { this.settleBusy = false; this.alertService.showAlert('Manager approval', e?.error?.message || 'Wrong PIN'); },
    });
  }

  // Manager approval sent with the bill: for a complimentary bill, or for a bill-wise discount.
  private compApprovalBody(): { approverid: number | null; approverpin: string | null } {
    if (this.postBill.iscomplementary) return { approverid: this.compApproval.approverId, approverpin: this.compApproval.pin };
    if (this.billDiscActive) return { approverid: this.discApproval.approverId, approverpin: this.discApproval.pin };
    return { approverid: null, approverpin: null };
  }

  print() {
    const printContents = this.customPrintOut.nativeElement.innerHTML;
    const printWindow = window.open('', '', 'width=400,height=600');

    if (printWindow) {
      const doc = printWindow.document;

      // Create HTML elements safely
      const html = doc.createElement('html');
      const head = doc.createElement('head');
      const body = doc.createElement('body');

      // Add styles
      const style = doc.createElement('style');
      style.textContent = `
      body { font-family: Arial, sans-serif; padding: 0px; font-size: 10px; }
      h2 { color: #333; }
      button,select,.no-print { display: none; }  
     .order-list {
  display: flex;
  flex-direction: column;
  background: #fff;
}

 .order-list .ls {
display: flex;
  flex-direction: row;
  justify-content: space-between;
  padding: 5px 0px;
  font-size: 13px;
}

 .order-list .ls h2{
 width:30%;
 font-size: 14px;
  margin: 0;
  font-weight:normal;
  }

 .order-list .ls .text-left {
  text-align: left;
}
 .order-list .ls p {
  margin-bottom: 0px;
  width: 20%;
  text-align: right;
  font-weight: normal;
  margin-top:0;
}

 .order-list .ls p.spl-bg {
  width: auto;
}
 .order-list .ls p {
  margin-bottom: 0px;
  width: 20%;
  text-align: right;
  font-weight: normal;
}
  .price-tag .ls .pr-lft h4{
	text-align:right;
font-size:14px;
border-top:1px solid #ccc;
margin:0px;
padding:10px 0px;
font-weight:normal;
}
.price-tag .ls .pr-lft h4.show{
display:block;
}
.price-tag .ls .pr-lft h4.hide{
display:none;
}
.price-tag .ls .pr-lft h4 span{
margin-left:10px;
}

 .order-list .ls.hd{
 border-top:1px solid #ccc;
 padding:7px 0px;
 border-bottom:1px solid #ccc;
  }

.price-tag .ls .pr-lft h4 span.spl{
width: 150px;
  display: inline-block;
  font-weight:bold;
  }
  .order-list .ls.spl{
  display:none;
  }
    `;
      head.appendChild(style);

      // Set print contents
      body.innerHTML = printContents;

      // Auto-print and close after printing
      body.onload = () => {
        // console.log('onloading');
        printWindow?.print();
        printWindow?.close();
      };

      html.appendChild(head);
      html.appendChild(body);

      doc.documentElement.replaceWith(html); // replaces current empty <html> with the new one
    }
  }

  ngOnInit(): void {
    merge(this.hub.on('OrderUpdated'), this.hub.resync$)
      .pipe(debounceTime(400), takeUntil(this.destroy$))
      .subscribe(() => this.refreshKotStatus());
    // The same events the seat board listens to.
    merge(this.hub.on('OrderUpdated'), this.hub.on('OrderSettled'), this.hub.on('SeatingChanged'), this.hub.on('TableStatus'), this.hub.resync$)
      .pipe(debounceTime(400), takeUntil(this.destroy$))
      .subscribe(() => this.refreshPartyStage());
    this.calc$
      .pipe(
        switchMap(() => this.query.calculateBill(this.buildCalcRequest()).pipe(catchError(() => of(null)))),
        takeUntil(this.destroy$),
      )
      .subscribe((res: any) => {
        if (this.hasUnsentOrder()) return; // items were added meanwhile: the estimate is showing
        if (!res?.data) {
          this.alertService.showAlert('Error', 'Could not calculate the discount. Please choose it again.');
          return;
        }
        this.applyCalc(res.data);
      });
    this.phoneLookup$
      .pipe(
        debounceTime(400),
        switchMap((phone) => this.query.getCustomersByPhone(phone)),
        takeUntil(this.destroy$),
      )
      .subscribe({
        next: (res: any) => this.onPhoneMatches(res?.data || []),
        error: () => (this.phoneMatches = []),
      });
    this.loadMasterData();
    this.getParameterValue();
    if(this.typeId != 1){
      this.getOrderReport(new Date(), new Date(), 'all');
    }
    this.searchMenuList();
  }

  loadMasterData(): void {
    this.getCustomerList();
    this.getFoodMenuList();
    this.getDiscountList();
    this.getTaxList();
    this.getorderTypeList();
    this.getExtraChargesList();
  }

  // Where the unsent order of this screen is kept on this device (table / order type / party / guest).
  private localOrderSlot() {
    // Seat / party flow: the party alone is the key. Its tableId changes once the party loads
    // (route value first, then the party's first table), so it cannot be part of the key.
    if (this.partyId) return { tableId: 0, floorId: 0, typeId: 1, partyId: this.partyId, guest: null };
    return {
      tableId: this.tableId,
      floorId: this.floorId,
      typeId: this.typeId,
      partyId: this.partyId || 0,
      guest: this.splitMode && !this.partyId ? this.selectedGuest : null,
    };
  }

  // Puts back the order saved on this device (Save order button) when nothing is being typed in.
  // Runs after the table's sent orders are loaded, so the saved order shows under "New Order".
  getLocalOrderStorage() {
    if (this.hasUnsentOrder()) return;
    this.orderLocalStorage.getOrderDetail(this.localOrderSlot()).subscribe((saved: any) => {
      const order = saved?.orderDetail;
      if (!order?.orderdetail?.length || this.hasUnsentOrder()) return;
      this.postBill.orders.push({
        ...order,
        orderid: 0,
        tableid: this.tableId,
        ordertypeid: this.typeId,
        partyid: this.partyId || null,
        flag: false,
        orderdetail: order.orderdetail.map((d: any) => ({ ...d })),
      });
      if (order.comments && !this.inputComment) this.inputComment = order.comments;
      this.calculatetotalprice();
      this.isSettle = false;
      this.isKOT = true;
      this.changeDetectRef.detectChanges();
    });
  }

  // Save order: keeps the unsent items on this device until the KOT is sent.
  setLocalOrderStorage() {
    const orderDetail = (this.postBill.orders || []).find((o: any) => !o.orderid);
    if (!orderDetail?.orderdetail?.length) {
      this.orderLocalStorage.setOrderDetail(this.localOrderSlot(), false);
      this.alertService.showAlert('Alert !', 'Add items to save the order.');
      return;
    }
    const toSave = { ...orderDetail, comments: this.inputComment || orderDetail.comments || null };
    this.orderLocalStorage.setOrderDetail({ ...this.localOrderSlot(), orderDetail: toSave }, true).subscribe(() => {
      this.alertService.showAlert('Saved', 'Order saved on this device. Send the KOT when ready.');
    });
  }

  onCustomerNameChange(value: string) {
    if (!value) {
      this.selectedcustomerid = null;
    }
  }

  onCustomerSelect(event: any): void {
    console.log(event, 'customer-event');
    const customer = event.item;

    if (!customer) {
      return;
    }

    this.applyCustomer(customer);

    // return ;
    // let inputValue = event.target.value;
    // this.selectedcustomerid = inputValue;
    // // this.postBill.
    // console.log(inputValue);
  }

  // "name · phone" of the order's customer ('' when none): hover text of the customer icon.
  get customerLabel(): string {
    return [this.selectedcustomername, this.selectedcustomerphoneno].filter(Boolean).join(' · ');
  }

  // View icon in the bill list: take away (2) and home delivery (3).
  get billView(): boolean {
    return this.typeId == 2 || this.typeId == 3;
  }

  billItemsModalRef?: BsModalRef;
  viewedBill: any = null;
  viewedItems: any[] | null = null;
  viewedInfo: any = null;
  viewBill(bill: any, template: TemplateRef<void>): void {
    this.viewedBill = bill;
    this.viewedItems = null;
    this.viewedInfo = null;
    this.billItemsModalRef = this.modalService.show(template, { class: 'modal-lg' });
    this.query.getBillItems(bill.billId).subscribe({
      next: (r: any) => { if (this.viewedBill === bill) { this.viewedInfo = r?.bill || null; this.viewedItems = r?.data || []; } },
      error: (e: any) => {
        this.billItemsModalRef?.hide();
        this.alertService.showAlert('Error', e?.error?.message || 'Could not load the items');
      },
    });
  }

  customerModalRef?: BsModalRef;
  openCustomer(template: TemplateRef<void>): void {
    this.customerModalRef = this.modalService.show(template);
  }

  clearCustomer(): void {
    this.selectedcustomerid = 0;
    this.selectedcustomername = '';
    this.selectedcustomerphoneno = null;
    this.selectedcustomeraddress = '';
    this.selectedcustomeremail = '';
    this.phoneMatches = [];
  }

  // An existing customer: its stored name / phone / address are used and the name is locked.
  applyCustomer(customer: any): void {
    this.selectedcustomerid = customer.customerid;
    this.selectedcustomername = customer.name;
    this.selectedcustomerphoneno = customer.contactnumber;
    this.selectedcustomeraddress = customer.address;
    this.selectedcustomeremail = customer.email || '';
    this.lockedCustomerPhone = customer.contactnumber;
    this.phoneMatches = [];
  }

  // Customers are matched on the phone number only (digits; last 10 when both have 10+).
  private phoneDigits(phone: any): string {
    return String(phone ?? '').replace(/\D/g, '');
  }

  private samePhone(a: any, b: any): boolean {
    const x = this.phoneDigits(a), y = this.phoneDigits(b);
    if (x.length < 6 || y.length < 6) return false;
    return x.length >= 10 && y.length >= 10 ? x.slice(-10) === y.slice(-10) : x === y;
  }

  // Typing another number releases the locked customer; a full number is checked against the customer master.
  onPhoneChange(value: any): void {
    if (this.selectedcustomerid > 0) {
      if (!this.samePhone(this.lockedCustomerPhone, value)) {
        this.selectedcustomerid = 0;
        this.selectedcustomeremail = '';
      }
    }
    this.phoneMatches = [];
    const digits = this.phoneDigits(value);
    if (digits.length >= 6 && !(this.selectedcustomerid > 0)) {
      this.phoneLookup$.next(String(value));
    }
  }

  private onPhoneMatches(matches: any[]): void {
    // The number may have changed while the lookup ran.
    const fresh = matches.filter((c: any) => this.samePhone(c.contactnumber, this.selectedcustomerphoneno));
    if (this.selectedcustomerid > 0 || !fresh.length) {
      this.phoneMatches = [];
    } else if (fresh.length === 1) {
      this.applyCustomer(fresh[0]);
    } else {
      this.phoneMatches = fresh;
    }
    this.changeDetectRef.detectChanges();
  }

  // A new dine-in order on a table seated from the waitlist starts with the token's customer.
  private prefillSeatedGuest(tableId: any): void {
    this.query.getSeatedGuest(tableId).subscribe({
      next: (res: any) => {
        const guest = res?.data;
        // Skip when the user already entered a customer or the table changed meanwhile.
        if (!guest || this.tableId != tableId || this.selectedcustomerid > 0 || this.selectedcustomername?.trim()) return;
        const matches: any[] = guest.customers || [];
        if (matches.length === 1) {
          this.applyCustomer(matches[0]);
        } else {
          this.selectedcustomername = guest.customername;
          this.selectedcustomerphoneno = guest.mobile;
          this.selectedcustomeremail = guest.email || '';
          this.phoneMatches = matches;
        }
        this.changeDetectRef.detectChanges();
      },
      error: () => {},
    });
  }

  // onWaiterSelect(event:any){
  //   let inputValue = event.target.value;
  //   this.selectedwaiterid = inputValue;
  // }

  onOrderTypeSelect(event: any) {
    let inputValue = event.target.value;
    this.selectedordertypeid = inputValue;
  }

  onSelectedBill(ind: any) {
    if (!this.postBill.orders[ind] || this.postBill.orders[ind].orderid === 0) {
      return;
    }
    this.postBill.orders[ind].flag = !this.postBill.orders[ind].flag;
  }

  onOrderDecrement(ind: any) {}

  getParameterValue() {
    this.activeRoute.paramMap.subscribe(async (params: any) => {
      const previousTypeId = this.typeId;
      this.partyId = Number(params?.get('partyId')) || 0;
      this.tableId = params?.get('tableId');
      this.floorId = params?.get('floorId');
      this.typeId = params?.get('typeId');
      this.tableName = params?.get('tableName');
      if (this.partyId) {
        this.typeId = 1;
        this.tableId = this.tableId ?? 0;
        this.floorId = this.floorId ?? 0;
        this.tableName = this.tableName ?? '';
        this.loadParty();
      } else if (this.itemNotes) {
        this.loadNoteSettings();
      }
      // Angular reuses this screen when moving between menu entries (e.g. Take away -> Express Stall):
      // drop the unsent order and re-pick the categories for the new order type.
      if (previousTypeId != null && previousTypeId != this.typeId) {
        await this.resetPostBill();
        this.applyMenuFilter();
        // Reload the bill list for the new order type (Take away / Express Stall / Home Delivery).
        this.getAllOrderlist = [];
        if (this.typeId != 1) this.getOrderReport(new Date(), new Date(), 'all');
      } else if (previousTypeId == null) {
        // First visit: the menu / order types may already be cached (e.g. coming from a master screen),
        // in which case they were filtered before the order type was known. Filter again now.
        this.applyMenuFilter();
      }
      this.getOrderByTable(this.tableId, this.typeId);
    });
  }

  getorderTypeList() {
    //this.stateService.setLoadingState(true);

    this.query.getOrderTypes().subscribe({
      next: (res: any) => {
        this.orderTypeList = res.data ? res.data : [];
        this.branchHasStall = !!res.expressStall;
        this.expressStallNoTax = !!res.expressStallNoTax;
        console.log(res, 'res');
        this.applyMenuFilter();
      },
      error: (err: any) => {},
      //complete: () => this.stateService.setLoadingState(false)
    });
  }

  getCustomerList() {
    // .pipe(take(1))
    console.log(this.customerList, '<---this.customerList--->');
    this.query.getCustomers().subscribe({
      next: (res: any) => {
        console.log(res, 'res');
        this.customerList = res.data ? res.data : [];
        if (res.status == 'success') {
          console.log(this.customerList);
        }
      },
      error: (err: any) => {},
    });
  }

  getCustomerById(customerId: number) {
    let customer = this.customerList.find((customer: any) => customer.customerid === customerId);
    if (customer) {
      // Keep the id too, so the next KOT on this table does not create the customer again.
      this.applyCustomer(customer);
    }
  }


  
  // getWaiterList(){
  //   this.query.getWaiters().subscribe({
  //     next:((res:any)=>{
  //       this.waiterList = res.data;
  //       if(res.status=='success'){
  //         console.log(this.waiterList);
  //       }
  //     }),
  //     error:((err:any)=>{
  //     })
  //   })
  // }

  getFoodMenuList() {
    this.query.getFoodMenuList().subscribe({
      next: (res: any) => {
        console.log(res, 'res111');
        this.allFoodMenuList = res.menu;
        this.applyMenuFilter();
      },
      error: (err: any) => {},
    });
  }

  // API appsettings BillingSettings:ExpressStallNoTax: Express Stall orders are not taxed.
  expressStallNoTax = false;

  // Dine-in (1), take away (2), home delivery (3): customer button in the footer, no tool row buttons.
  get footerCustomer(): boolean {
    return [1, 2, 3].includes(Number(this.typeId));
  }

  // Take away (2) and home delivery (3) bill with "KOT & Print Bill". Settle shows there only for an order
  // that is already sent and still open (a reopened bill), which cannot be closed any other way.
  get showSettle(): boolean {
    if (this.typeId != 2 && this.typeId != 3) return true;
    return this.isSettle && (this.postBill?.orders || []).some((o: any) => o.orderid);
  }

  get isExpressStall(): boolean {
    return this.branchHasStall && isExpressStallType(this.orderTypeList.find((x: any) => x.ordertypeid == this.typeId));
  }

  // Categories marked "Express Stall" in the category master belong to the stall only: the stall screen
  // lists just those, the other order screens leave them out. In a branch without Express Stall the flag is ignored.
  applyMenuFilter() {
    this.foodMenuList = !this.branchHasStall
      ? this.allFoodMenuList
      : this.allFoodMenuList.filter((x: any) => !!x.expressstall === this.isExpressStall);
    this.foodMenuSearchList = this.foodMenuList
      .map((x: any) => x.orderdetail)
      .flat();
    if (this.foodMenuList.length) {
      this.getSubMenuList(this.foodMenuList[0].id);
    } else {
      this.subMenuList = [];
    }
  }

  getDiscountList() {
    this.query.getDiscounts().subscribe({
      next: (res: any) => {
        this.discountList = res.data ? res.data : [];
        this.calculatetotalprice(); // automatic discounts in the estimate
      },
      error: (err: any) => {},
    });
  }

  // getExtrasList(){
  //   this.query.getExtraCharges().subscribe({
  //     next:((res:any)=>{
  //       this.extraList = res.data;
  //       console.log(res,'get-getExtraCharges-list');
  //     }),
  //     error:((err:any)=>{

  //     })
  //   })
  // }

  async getTaxList() {
    this.query.getTax().subscribe({
      next: async (res: any) => {
        console.log(res, 'getTax');
        this.taxList = res.data ? res.data : [];
        this.postBill.taxList = this.taxList;
        this.calculatetotalprice();
      },
      error: (err: any) => {},
    });
  }

  async getExtraChargesList() {
    this.query.getExtraCharges().subscribe({
      next: async (res: any) => {
        console.log(res, 'getExtra');
        this.extraList = res.data ? res.data : [];
        this.calculatetotalprice();
      },
      error: (err: any) => {},
    });
  }

  onChangeDiscountSelect(event: any) {
    const selectedValue = event.target.value;
    if (this.discountList[selectedValue]?.discountname == 'customize') {
      this.selectDiscount.flag = true;
    } else {
      this.selectDiscount.flag = false;
    }
  }

  // Discounts shown in the % panel: { discountname, amount } (server totals, or the estimate while items are unsent).
  appliedDiscounts: any[] = [];

  // The "customize" discount of the master (the typed extra amount); -1 = none.
  get customDiscountIndex(): number {
    return (this.discountList || []).findIndex((d: any) => d.discountname == 'customize');
  }

  applyCustomDiscount(): void {
    const amount = Number(this.selectDiscount.value);
    if (!(amount > 0)) {
      this.alertService.showAlert('Discount', 'Enter the discount amount');
      return;
    }
    this.selectDiscount.flag = true;
    this.onDiscountSelect(this.customDiscountIndex);
  }

  clearCustomDiscount(): void {
    this.selectDiscount.flag = false;
    this.onDiscountSelect(-1);
  }

  discountLabel(d: any): string {
    if (d.discountname == 'customize') return 'Custom amount';
    const value = d.discounttype == 'percentage' ? `${Number(d.discountrate)}%` : `₹${Number(d.discountrate)}`;
    const range = d.discountrangestatus ? ` (bills ₹${Number(d.discountfrom)} - ₹${Number(d.discountto)})` : '';
    return `${d.discountname} - ${value}${range}`;
  }


  onDiscountSelect(inputId: any): void {
    //const selectedValue = event.target.value;
    const selectedValue = inputId;

    if (selectedValue != -1) {
      this.postBill.discountFlag = true;
      // this.postBill.discount = this.discountList[selectedValue].discountrate;
      this.postBill.discountType =
        this.discountList[selectedValue].discounttype;
      this.postBill.discountIndex = Number(selectedValue);
      this.postBill.discountid = [this.discountList[selectedValue].discountid];
      this.discountModalRef?.hide();
    } else {
      this.postBill.discountFlag = false;
      this.postBill.discount = 0;
      this.postBill.discountType = '';
      this.postBill.discountIndex = -1;
      this.postBill.discountid = [];
      this.selectDiscount.value = 0;
      // this.postBill.discount = 0;
    }
    this.calculatetotalprice();
  }

  async addOrderList(InputObject: any) {
    console.log(InputObject, 'Object');
    if (this.partyId) {
      if (this.party?.status === 'billed') {
        this.alertService.showAlert('Alert !', 'The final bill of this party is generated. Items cannot be added.');
        return;
      }
      // A menu item takes the chosen seat; "+" on a cart line keeps that line's seat.
      if (!('seatid' in InputObject)) {
        InputObject = { ...InputObject, seatid: this.partySeatId, seatname: this.seatNameOf(this.partySeatId), note: '' };
      }
    }
    let orderIndex = this.postBill.orders.findIndex(
      (x: { orderid: number }) => x.orderid === 0,
    );
    if (orderIndex !== -1) {
      let order = this.postBill.orders[orderIndex];
      let itemIndex = order.orderdetail.findIndex(
        (x: any) => x.itemid === InputObject.itemid && (!this.partyId || (x.seatid ?? null) === (InputObject.seatid ?? null)),
      );
      if (itemIndex !== -1) {
        this.postBill.orders[orderIndex].orderdetail[itemIndex].qty += 1;
        //this.postBill.orders[orderIndex].orderdetails[itemIndex].sumofprice += InputObject.price;
        this.postBill.orders[orderIndex].orderdetail[itemIndex].sumofprice =
          parseFloat(
            (
              this.postBill.orders[orderIndex].orderdetail[itemIndex]
                .sumofprice + InputObject.price
            ).toFixed(2),
          );
      } else {
        InputObject.qty = InputObject.qty ? InputObject.qty : 1;
        InputObject.sumofprice = InputObject.sumofprice
          ? InputObject.sumofprice
          : InputObject.price;
        this.postBill.orders[orderIndex].orderdetail.push({ ...InputObject });
      }
      order.totalprice = order.totalprice + InputObject.price;
    } else {
      InputObject.qty = InputObject.qty ? InputObject.qty : 1;
      InputObject.sumofprice = InputObject.sumofprice
        ? InputObject.sumofprice
        : InputObject.price;
      this.postBill.orders.push({
        orderid: 0,
        waiterid: this.selectedwaiterid,
        tableid: this.tableId,
        timedate: new Date().toISOString(),
        customerid: this.selectedcustomerid,
        bookingid: 0,
        ordertypeid: this.typeId,
        orderdetail: [{ ...InputObject }],
        totalprice: InputObject.price,
        status: '',
        billingid: 0,
        printf: false,
        comments: this.inputComment,
        partyid: this.partyId || null,
      });
    }
    this.calculatetotalprice();
    this.isSettle = false;
    this.isKOT = true;
  }

  substractOrder(ind: any) {
    let orderIndex = this.postBill.orders.findIndex(
      (x: { orderid: number }) => x.orderid === 0,
    );
    if (orderIndex !== -1) {
      let localPrice = this.postBill.orders[orderIndex].orderdetail[ind].price;
      if (this.postBill.orders[orderIndex].orderdetail[ind].qty != 1) {
        this.postBill.orders[orderIndex].orderdetail[ind].qty -= 1;
        this.postBill.orders[orderIndex].orderdetail[ind].sumofprice =
          parseFloat(
            (
              this.postBill.orders[orderIndex].orderdetail[ind].sumofprice -
              localPrice
            ).toFixed(2),
          );
        this.postBill.orders[orderIndex].totalprice = parseFloat(
          (this.postBill.orders[orderIndex].totalprice - localPrice).toFixed(2),
        );
      } else {
        this.postBill.orders[orderIndex].orderdetail.splice(ind, 1);
        this.postBill.orders[orderIndex].totalprice = parseFloat(
          (this.postBill.orders[orderIndex].totalprice - localPrice).toFixed(2),
        );
        console.log(
          this.postBill.orders[orderIndex].orderdetail.length,
          '---len',
        );
        if (this.postBill.orders[orderIndex].orderdetail.length == 0) {
          this.postBill.orders.splice(orderIndex, 1);
          this.isSettle = true;
          this.isKOT = false;
        }
      }
      this.calculatetotalprice();
    }
  }

  setNewOrder() {
    this.selectedwaiterid = localStorage.getItem('userid');
    let orderDetail = this.postBill.orders[this.postBill.orders.length - 1];
    const inputParamStorage = this.localOrderSlot();

    if (orderDetail.orderid) return;

    // A customer typed in (not picked from the list) is created in the customer master first,
    // as Settle does, so the KOT is saved with the customer id.
    if (!this.selectedcustomerid && this.selectedcustomername?.trim()) {
      this.query
        .addCustomer({
          customerid: 0,
          name: this.selectedcustomername.trim(),
          contactnumber: this.selectedcustomerphoneno,
          email: this.selectedcustomeremail || '',
          address: this.selectedcustomeraddress,
          branchid: Number(localStorage.getItem('branchid') || 1),
          outletid: Number(localStorage.getItem('outletid') || 1),
        })
        .subscribe({
          next: (customerRes: any) => {
            this.selectedcustomerid = customerRes?.data?.customerid || 0;
            this.query.clearCustomerCache();
            this.setNewOrder();
          },
          error: (err: any) => {
            this.alertService.showAlert('Error', err?.error?.message || 'Could not save the customer');
          },
        });
      return;
    }

    orderDetail.customerid = this.selectedcustomerid
      ? this.selectedcustomerid
      : 0;
    orderDetail.waiterid = this.selectedwaiterid ? this.selectedwaiterid : 0;
    orderDetail.timedate = new Date().toISOString(); // when the KOT is sent, not when the first item was added
    orderDetail.comments = this.inputComment;
    orderDetail.guestlabel = this.splitMode && !this.partyId ? this.selectedGuest : null;
    orderDetail.partyid = this.partyId || null;
    if (this.partyId) orderDetail.status = 'submitted';

    console.log(orderDetail, 'set-new-orderDetail');
    this.query.setOrderList(orderDetail).subscribe({
      next: (res: any) => {
        if (res.status == 'Success') {
          this.orderLocalStorage.setOrderDetail(inputParamStorage, false);
          if (this.partyId) this.loadParty();
          this.getOrderByTable(this.tableId, this.typeId);
          this.changeDetectRef.detectChanges();
          this.inputComment = '';
          const failed = (res.printResults || []).filter((r: any) => !r.ok);
          if (failed.length) {
            this.alertService.showAlert(
              'KOT saved - printing failed',
              'Not printed in: ' + failed.map((r: any) => `${r.kitchen} (${r.printer || 'default printer'})`).join(', ') +
              '. Check the printer and use the print button on the order to reprint.',
            );
          } else {
            this.alertService.showAlert(
              'Success',
              'KOT has been sent successfully',
            );
          }
        } else {
          this.inputComment = '';
          this.alertService.showAlert(
            'Error !',
            'KOT has not been sent. Kindly check and resend.',
          );          
        }
      
      },
      error:async (err: any) => {
        this.alertService.showAlert('Error', err.error.message);
         await this.resetPostBill();
         await this.getOrderByTable(this.tableId, this.typeId);        
        //console.log(err, 'set New Order ');
      },
    });
  }
  //Cash / UPI / Card / Split

  setPrintBill() {
    this.postBill.lifecycleStatus = 'printed';
    this.postBill.iscomplementary = false;
    this.postBill.complementaryreason = '';
    this.postBill.status = 'unpaid';
    this.postBill.paidamount = null;
    this.postBill.notes = null;
    this.updateBillId > 0 ? this.updateNewBill(this.updateBillId) : this.setNewBill();
  }

  async setNewBill(lifeStatus?: any) {
    let createBillObj = {
      billId: 0,
      lifecycleStatus: this.postBill.lifecycleStatus,
      dateTime: new Date().toISOString(),
      customerid: this.selectedcustomerid,
      phone: this.selectedcustomerphoneno,
      address: this.selectedcustomeraddress,
      billname: this.selectedcustomername,
      gstin: '',
      comments: '',
      totalamount: this.postBill.totalAmount,
      billamount: this.postBill.billAmount,
      tax: this.postBill.tax,
      extraamount: this.postBill.extraAmount,
      // Only the typed "customize" amount: the API applies the automatic discounts itself.
      discount: this.postBill.discountFlag ? Number(this.selectDiscount.value) || 0 : 0,
      discountid: this.postBill.discountid,
      orderids: [],
      taxid: [],
      extraid: [],
      subtotal: this.postBill.subTotalAmount,
      paidamount: this.postBill.paidamount ? this.postBill.paidamount : null,
      paymentmode: this.postBill.paymentmode ? this.postBill.paymentmode : null,
      firstpart: this.firstPartForSave,
      status: this.postBill.status,
      notes: this.postBill.notes,
      iscomplementary: this.postBill.iscomplementary,
      complementaryreason: this.postBill.complementaryreason,
      ...this.compApprovalBody(),
      ...this.billDiscBody(),
    };

    createBillObj.orderids = this.postBill.orders
      .filter((x: any) => x.flag)
      .map((x: any) => x.orderid);
    // No tax ids on an untaxed Express Stall bill (BillingSettings:ExpressStallNoTax).
    createBillObj.taxid = this.expressStallNoTax && this.isExpressStall
      ? []
      : this.postBill.taxList.map((x: any) => x.taxid);

    this.query
      .setBillList(createBillObj)
      .pipe(
        finalize(async () => {
          if (this.typeId != 1) {
            await this.refreshData();
          }
          if (this.typeId == 1) {
            this.redirectRoutePage();
          }
        }),
      )
      .subscribe({
        next: async (res: any) => {
          console.log(res, 'result of bill list');

          if (res.status == 'Success') {
            this.alertService.showAlert(
              'Success',
              'Bill has been created successfully',
            );
          } else {
            this.alertService.showAlert(
              'Error',
              'Bill has not created Please try again.',
            );
          }
        },
        error: (err: any) => {
          this.alertService.showAlert('Error', err.error.message);
        },
      });
  }

  redirectRoutePage() {
    console.log(this.typeId, '---swithc');
    if (this.typeId == 1) {
      this.router.navigate(['/dinein']);
    } else if (this.typeId == 2) {
      this.router.navigate(['/take-away']);
    } else if (this.typeId == 3) {
      this.router.navigate(['/home-delivery']);
    } else if (this.isExpressStall) {
      // no list page for the stall: stay here and start the next order
      this.refreshData();
    } else {
      this.router.navigate(['/']); // fallback route
    }
  }

  async updateNewBill(inputBillId: any) {
    let updateBillObj = {
      billId: inputBillId,
      lifecycleStatus: this.postBill.lifecycleStatus,
      paidamount: this.postBill.paidamount ? this.postBill.paidamount : null,
      paymentmode: this.postBill.paymentmode ? this.postBill.paymentmode : null,
      firstpart: this.firstPartForSave,
      status: this.postBill.status,
      notes: this.postBill.notes,
      iscomplementary: this.postBill.iscomplementary,
      complementaryreason: this.postBill.complementaryreason,
      orderids: [],
      ...this.compApprovalBody(),
      ...this.billDiscBody(),
    };

    updateBillObj.orderids = this.postBill.orders
      .filter((x: any) => x.flag)
      .map((x: any) => x.orderid);

    this.query.updateBillList(updateBillObj).pipe(
      finalize(async () => {
        if (this.typeId != 1) {
            this.getOrderReport(new Date(), new Date(), 'all');
        }
        await this.resetPostBill();
        if (this.typeId == 1) {
            this.redirectRoutePage();
        }
      })
    ).subscribe({
      next: async (res: any) => {
        if (res.status == 'Success') {
          await this.resetPostBill();
          this.redirectRoutePage();        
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
        this.alertService.showAlert('Error', err.error.message);
      },
    });
  }

  searchMenuList() {
    // this.inputSearchMenu.valueChanges.pipe(debounceTime(100)).subscribe((x:any)=>{
    //   this.getSubMenuListBySearch(this.inputSearchMenu);
    // })

    this.inputSearchMenu.valueChanges
      .pipe(debounceTime(300), takeUntil(this.destroy$))
      .subscribe((value: any) => {
        console.log(value, '---value--');
        this.getSubMenuListBySearch(value);
      });
  }

  resetPostBill() {
    this.savedTotals = null;
    this.editDraft = null;
    this.postBill = {
      ...this.defaultPostBill,
      orders: [],
      taxList: [],
      discountList: [],
      discountid: [],
      extraList: [],
    };
    this.clearCustomer();
    this.customerFilledFor = 0;
    this.inputComment = '';
    this.payMode = 'cash';
    this.cashReceived = null;
    this.otherPaid = null;
    this.otherTouched = false;
    this.payRef = '';
    this.compReason = '';
    this.compApproval = { approverId: null, pin: '' };
    this.payNotes = '';
    this.billDiscValue = null;
    this.billDiscTouched = false;
    this.discApproval = { approverId: null, pin: '' };
    this.settleBusy = false;
    this.isPrinted = false;
    this.updateBillId = -1;
    this.isSettle = false;
    this.isKOT = false;
    this.selectDiscount = {
      id: -1,
      value: 0,
      flag: false,
    };

    this.changeDetectRef.detectChanges();
    console.log(this.postBill, 'reset-post-bill');
  }

  async getOrderByTable(id: any, typeId: Number) {
    if ((!id && !this.partyId) || !typeId) { this.getLocalOrderStorage(); return; } // ✅ guard
    this.stateService.setLoadingState(true);
    this.postBill.orders = [];

    let localGetOrder;

    if (this.partyId) {
      localGetOrder = this.dinein.partyOrders(this.partyId);
    } else if (typeId == 1) {
      await this.refreshGuestTabs(id);
      localGetOrder = this.query.getOrderByTableId(id, this.splitMode ? this.selectedGuest : undefined);
    } else {
      localGetOrder = this.query.getOrderByType(typeId);
    }

    localGetOrder.subscribe({
      next: (res: any) => {
        this.savedTotals = res.totals ?? null;
        if (res.status == 'Success') {
          console.log(res, 'get-order-by-table--');
          this.postBill.orders = res.data.map((x: any) => {
            return { ...x, flag: true };
          });

          this.postBill.orders = res.data.map((x: any) => {
            if (x.status == 'printed') {
              this.isPrinted = true;
              this.updateBillId = x.billingid;
            } else if (x.billingid > 0) {
              // A settled bill reopened for editing: settling or printing updates that same bill.
              this.updateBillId = x.billingid;
            }
            return { ...x, flag: true };
          });

          this.getCustomerById(this.postBill.orders[0]?.customerid);

          console.log(this.postBill.orders);
          this.isSettle = true;
          this.isKOT = false;
          this.calculatetotalprice();
          if (this.isPrinted && this.typeId == 1) {
            this.openSettle('settle');
          }
          this.changeDetectRef.detectChanges();
        } else if (typeId == 1 && !this.partyId && !this.selectedcustomerid && !this.selectedcustomername?.trim()) {
          // No open order yet: take the customer of the token seated here (if any).
          this.prefillSeatedGuest(id);
        }
        // After a reset (e.g. a failed KOT) the party's customer is put back.
        if (this.partyId) this.prefillPartyCustomer();

        this.stateService.setLoadingState(false);
        console.log(res, 'getOrderBy Table ');
        this.getLocalOrderStorage();
      },
      error: (err: any) => {
        this.stateService.setLoadingState(false);
        this.getLocalOrderStorage();
      },
    });
  }

  // Guest tabs of the table; keeps the chosen guest while it still has open orders.
  async refreshGuestTabs(tableId: any) {
    try {
      const res: any = await firstValueFrom(this.query.getTableGuests(tableId));
      this.guestTabs = res?.data?.guests || [];
    } catch {
      this.guestTabs = [];
    }
    if (!this.guestTabs.some((g: any) => g.guestlabel === this.selectedGuest)) {
      this.selectedGuest = this.guestTabs.length ? this.guestTabs[0].guestlabel : null;
    }
  }

  selectGuest(label: string | null) {
    if (label === this.selectedGuest) return;
    if (this.postBill.orders.some((o: any) => !o.orderid)) {
      this.alertService.showAlert('Alert !', 'Send the new KOT before switching guests.');
      return;
    }
    this.selectedGuest = label;
    this.isPrinted = false;
    this.updateBillId = -1;
    this.getOrderByTable(this.tableId, this.typeId);
  }

  // ---- Editing a sent order of a reopened bill (settled bill opened again for changes) ----
  editDraft: any = null;
  savingDraft = false;

  canEditSentOrder(order: any): boolean {
    return this.updateBillId > 0 && !this.isPrinted && order.billingid > 0 && order.status === 'submitted';
  }

  startOrderEdit(order: any) {
    this.editDraft = { ...order, orderdetail: (order.orderdetail || []).map((d: any) => ({ ...d })) };
  }

  cancelOrderEdit() {
    this.editDraft = null;
  }

  changeDraftQty(index: number, step: number) {
    const line = this.editDraft?.orderdetail[index];
    if (!line) return;
    line.qty = Math.max(1, Math.min(100, Number(line.qty) + step));
    line.sumofprice = parseFloat((line.price * line.qty).toFixed(2)); // display only; the API prices the order
  }

  removeDraftLine(index: number) {
    this.editDraft?.orderdetail.splice(index, 1);
  }

  // One save per order: the kitchen and captain get one "edited" alert, and the bill total comes back from the API.
  saveOrderEdit() {
    const draft = this.editDraft;
    if (!draft || this.savingDraft) return;
    const original = (this.postBill.orders || []).find((o: any) => o.orderid === draft.orderid);
    const key = (lines: any[]) => JSON.stringify((lines || []).map((d: any) => [d.itemid, Number(d.qty)]));
    if (original && key(original.orderdetail) === key(draft.orderdetail)) {
      this.editDraft = null;
      return;
    }
    const done = (title: string, message: string) => {
      this.savingDraft = false;
      this.editDraft = null;
      this.alertService.showAlert(title, message);
      this.getOrderByTable(this.tableId, this.typeId);
    };
    const failed = (err: any) => {
      this.savingDraft = false;
      this.alertService.showAlert('Error', err?.error?.message || 'The order could not be saved');
    };
    this.savingDraft = true;
    if (!draft.orderdetail.length) {
      this.query.cancelOrderWithRemark(draft.orderid, 'All items removed while editing a reopened bill').subscribe({
        next: () => done('Success', 'Order ' + draft.orderid + ' cancelled'),
        error: failed,
      });
      return;
    }
    this.query.updateOrderList({
      orderid: draft.orderid,
      waiterid: draft.waiterid ?? 0,
      tableid: draft.tableid ?? 0,
      timedate: draft.timedate,
      customerid: draft.customerid ?? 0,
      bookingid: draft.bookingid ?? 0,
      ordertypeid: draft.ordertypeid,
      comments: draft.comments ?? null,
      guestlabel: draft.guestlabel ?? null,
      orderdetail: draft.orderdetail.map((d: any) => ({ orderdetailid: d.orderdetailid, itemid: d.itemid, qty: Number(d.qty), price: d.price, sumofprice: d.sumofprice })),
    }).subscribe({
      next: (res: any) => (res?.status === 'Success' ? done('Success', 'Order ' + draft.orderid + ' updated') : failed({ error: res })),
      error: failed,
    });
  }

  reprintKot(orderId: number) {
    this.query.reprintKot(orderId).subscribe({
      next: (res: any) => this.alertService.showAlert(res.status === 'Success' ? 'Success' : 'Error !', res.message),
      error: (err: any) => this.alertService.showAlert('Error !', err?.error?.message || 'Could not reprint the KOT'),
    });
  }

  openTableAction(mode: TableActionMode) {
    if (this.postBill.orders.some((o: any) => !o.orderid)) {
      this.alertService.showAlert('Alert !', 'Send the new KOT first.');
      return;
    }
    this.modalService.show(TableActionsComponent, {
      class: 'modal-lg',
      initialState: {
        mode,
        tableId: Number(this.tableId),
        tableName: String(this.tableName ?? ''),
        onDone: (res: any) => this.onTableActionDone(res),
      },
    });
  }

  private onTableActionDone(res: any) {
    const data = res?.data || {};
    if (res.mode === 'transfer' && data.toTableId) {
      // Everything moved: continue on the new table; otherwise stay here.
      const remaining = this.postBill.orders.filter((o: any) => !(data.movedOrders || []).includes(o.orderid));
      if (remaining.length === 0) {
        this.router.navigate(['/order', data.toTableId, data.floorid ?? this.floorId, 1, data.tablename]);
        return;
      }
    }
    if (res.mode === 'split') {
      this.selectedGuest = data.guestLabel ?? null;
      this.isPrinted = false;
      this.updateBillId = -1;
    }
    this.alertService.showAlert('Success', res.message || 'Done');
    this.getOrderByTable(this.tableId, this.typeId);
  }

  // What the totals panel shows:
  // - items not sent yet: an estimate worked out here, for display only. The API calculates the real
  //   amounts at CreateOrder / CreateBill.
  // - saved orders only: the amounts the API returned with them. Choosing a discount is the one
  //   Bill/Calculate call, so Settle shows the amount to collect.
  async calculatetotalprice() {
    if (this.hasUnsentOrder() || !this.savedTotals) {
      this.previewTotals();
    } else if (this.postBill.discountFlag || this.billDiscActive) {
      this.calc$.next();
    } else {
      this.applyCalc(this.savedTotals);
    }
  }

  private hasUnsentOrder(): boolean {
    return (this.postBill.orders || []).some((o: any) => !o.orderid);
  }

  // Item-wise tax of every menu item (item master: tax % + inclusive / exclusive), by item id.
  private itemTax(itemid: any): { rate: number; inclusive: boolean } {
    if (!this.itemTaxMap || this.itemTaxMapSource !== this.allFoodMenuList) {
      this.itemTaxMapSource = this.allFoodMenuList;
      this.itemTaxMap = new Map();
      for (const c of this.allFoodMenuList || []) {
        for (const i of c.orderdetail || []) {
          this.itemTaxMap.set(Number(i.itemid), { rate: Number(i.taxpercent) || 0, inclusive: i.taxinclusive !== false });
        }
      }
    }
    return this.itemTaxMap.get(Number(itemid)) ?? { rate: 0, inclusive: true };
  }
  private itemTaxMap?: Map<number, { rate: number; inclusive: boolean }>;
  private itemTaxMapSource: any;

  // Same steps as the API's BillCalculator.Compute: item-wise tax -> discount -> extra charges.
  private previewTotals() {
    // Same as the API: no tax on Express Stall orders when BillingSettings:ExpressStallNoTax is on.
    const noTax = this.expressStallNoTax && this.isExpressStall;
    let net = 0;
    let taxTotal = 0;
    for (const order of this.postBill.orders || []) {
      for (const line of order.orderdetail || []) {
        const amount = Number(line.sumofprice ?? Number(line.qty) * Number(line.price)) || 0;
        const { rate, inclusive } = noTax ? { rate: 0, inclusive: true } : this.itemTax(line.itemid);
        if (rate > 0 && amount) {
          const t = inclusive ? amount - amount / (1 + rate / 100) : (amount * rate) / 100;
          net += inclusive ? amount - t : amount;
          taxTotal += t;
        } else {
          net += amount;
        }
      }
    }
    let localtotalprice = net + taxTotal;
    this.postBill.subTotalAmount = parseFloat(net.toFixed(2));
    this.postBill.tax = parseFloat(taxTotal.toFixed(2));
    this.postBill.extraAmount = 0;

    // Discounts, as the API: every active one (not "customize") in range, each on the bill amount after tax,
    // plus the typed "customize" amount; never more than the bill amount.
    const billAmount = localtotalprice;
    let discountTotal = 0;
    const applied: any[] = [];
    for (const d of this.discountList || []) {
      if (d.active === false || d.discountname == 'customize') continue;
      const inRange = d.discountrangestatus ? d.discountfrom <= billAmount && d.discountto >= billAmount : true;
      if (!inRange || billAmount <= 0) continue;
      const amount = d.discounttype == 'percentage' ? (billAmount * d.discountrate) / 100 : d.discounttype == 'flat' ? Number(d.discountrate) : 0;
      if (!(amount > 0)) continue;
      discountTotal += amount;
      applied.push({ discountid: d.discountid, discountname: d.discountname, amount: parseFloat(amount.toFixed(2)) });
    }
    const custom = this.postBill.discountFlag ? Number(this.selectDiscount.value) || 0 : 0;
    if (custom > 0) {
      discountTotal += custom;
      applied.push({ discountname: 'Custom', amount: custom });
    }
    // Bill-wise discount (Settle popup), on the bill amount after tax, as the API.
    if (this.billDiscActive && billAmount > 0) {
      const v = Number(this.billDiscValue);
      const pct = this.billDiscType === 'percentage';
      const amount = pct ? (billAmount * Math.min(v, 100)) / 100 : v;
      if (amount > 0) {
        discountTotal += amount;
        applied.push({ discountname: pct ? `Bill discount ${v}%` : 'Bill discount', amount: parseFloat(amount.toFixed(2)) });
      }
    }
    discountTotal = Math.min(discountTotal, Math.max(billAmount, 0));
    localtotalprice -= discountTotal;
    this.postBill.discount = parseFloat(discountTotal.toFixed(2));
    this.appliedDiscounts = applied;

    if (this.extraList.length && localtotalprice) {
      let localextraAmount = 0;
      this.extraList.forEach((x: any) => {
        if (this.typeId != x.ordertypeid) return;
        const inRange = x.extrachargestatus
          ? x.extrachargefrom <= localtotalprice && x.extrachargeto >= localtotalprice
          : true;
        if (!inRange) return;
        let extraAmount = 0;
        if (x.extrachargetype === 'percentage') {
          extraAmount = (localtotalprice * x.extrachargerate) / 100;
        } else if (x.extrachargetype === 'flat') {
          extraAmount = x.extrachargerate;
        }
        if (extraAmount) {
          localtotalprice += Number(extraAmount) || 0;
          localextraAmount += Number(extraAmount) || 0;
        }
      });
      this.postBill.extraAmount = parseFloat(localextraAmount.toFixed(2));
    }

    const total = parseFloat(localtotalprice.toFixed());
    this.postBill.taxList = this.taxList;
    this.postBill.totalAmount = total;
    this.postBill.billAmount = total;
    this.postBill.paidamount = total;
    this.followTotal();
    this.changeDetectRef.markForCheck();
  }

  private buildCalcRequest() {
    const request: any = {
      orderIds: (this.postBill.orders || []).filter((o: any) => o.orderid > 0).map((o: any) => o.orderid),
      discountId: null,
      customDiscount: null,
      billDiscountType: this.billDiscActive ? this.billDiscType : null,
      billDiscountValue: this.billDiscActive ? Number(this.billDiscValue) : null,
    };
    const discountObject = this.discountList[this.postBill.discountIndex];
    if (discountObject) {
      request.discountId = discountObject.discountid;
      if (discountObject.discountname == 'customize') {
        request.customDiscount = Number(this.selectDiscount.value) || 0;
      }
    }
    return request;
  }

  private applyCalc(data: any) {
    this.postBill.subTotalAmount = data.subtotal;
    this.postBill.tax = data.tax;
    this.postBill.extraAmount = data.extraamount;
    this.postBill.discount = data.discount ?? 0;
    this.appliedDiscounts = data.discounts || [];
    this.postBill.taxList = this.taxList;
    this.postBill.totalAmount = data.total;
    this.postBill.billAmount = data.total;
    this.postBill.paidamount = data.total;
    this.followTotal();
    this.changeDetectRef.detectChanges();
  }

  // When the total changes (discount typed), the untouched second part of a two-mode payment follows it.
  private followTotal(): void {
    if (this.splitOther(this.payMode) && !this.otherTouched && this.cashReceived != null) {
      this.onCashTyped(this.payMode, this.cashReceived);
    }
  }

  async removeOrderList(Obj: any) {
    this.postBill.orders[0].items.findIndex((x: any) => x.itemID == Obj.id);
  }

  getSubMenuList(id: Number) {
    console.log(id, 'submenu-list', this.foodMenuList);
    let getFoodMenuList: any = {};

    const index = this.foodMenuList.findIndex((x: any) => x.id === id);
    getFoodMenuList =
      index !== -1 ? { data: this.foodMenuList[index], index } : null;

    this.foodMenuList.filter((x: any) => (x.flag = false));
    this.foodMenuList[getFoodMenuList.index].flag = true;
    this.subMenuList = getFoodMenuList.data.orderdetail;
    //this.foodMenuList
  }

  // Search by item name or item code (any case). An exact code match is listed first.
  getSubMenuListBySearch(searchText: any) {
    const text = String(searchText ?? '').trim().toLowerCase();
    if (!text) {
      // Search cleared: back to the category that was open.
      const open = this.foodMenuList.find((x: any) => x.flag) ?? this.foodMenuList[0];
      this.subMenuList = open ? open.orderdetail : [];
      return;
    }
    const codeOf = (y: any) => String(y.code ?? '').trim().toLowerCase();
    this.subMenuList = this.foodMenuSearchList
      .filter((y: any) => (y.name || '').toLowerCase().includes(text) || codeOf(y).includes(text))
      .sort((a: any, b: any) => Number(codeOf(b) === text) - Number(codeOf(a) === text));
  }

  // Enter in the search box: adds the item whose code is exactly what was typed, then clears the box.
  addByCode() {
    const text = String(this.inputSearchMenu.value ?? '').trim().toLowerCase();
    if (!text) return;
    const item = this.foodMenuSearchList.find((y: any) => String(y.code ?? '').trim().toLowerCase() === text);
    if (!item) return;
    this.addOrderList(item);
    this.inputSearchMenu.setValue('');
  }

  // ---- Take-away / delivery payment, entered on the panel (no popup) ----
  readonly payModes = [
    { value: 'cash', label: 'Cash', icon: 'pi pi-wallet' },
    { value: 'card', label: 'Card', icon: 'pi pi-credit-card' },
    { value: 'upi', label: 'UPI', icon: 'pi pi-mobile' },
    { value: 'cash_upi', label: 'Cash+UPI', icon: 'pi pi-wallet' },
    { value: 'cash_card', label: 'Cash+Card', icon: 'pi pi-wallet' },
    { value: 'upi_card', label: 'UPI+Card', icon: 'pi pi-mobile' },
    { value: 'complementary', label: 'Free', icon: 'pi pi-gift' },
  ];
  payMode = 'cash';
  cashReceived: number | null = null;
  /** The UPI / card part of a Cash + UPI / Cash + Card payment. */
  otherPaid: number | null = null;
  /** True once the cashier types the UPI / card part; until then it follows the cash (bill minus cash). */
  private otherTouched = false;
  payRef = '';
  compReason = '';

  setPayMode(mode: string) {
    this.payMode = mode;
    this.cashReceived = null;
    this.otherPaid = null;
    this.otherTouched = false;
    this.payRef = '';
    this.compReason = '';
    if (mode === 'complementary') {
      this.compApproval = { approverId: null, pin: '' };
      complimentaryPinRequired(this.dinein).subscribe({ next: (v) => (this.compPin = v) });
    }
  }

  // Popup payment, then next(). "Free" = complimentary: needs a reason and (when set) a manager's PIN,
  // checked here first and again by the API.
  payInline(next: () => void): void {
    if (this.payMode !== 'complementary') {
      if (this.applyInlinePayment()) next();
      return;
    }
    if (!this.compReason.trim()) { this.alertService.showAlert('Complimentary', 'Enter the reason for the complimentary bill'); return; }
    const done = () => {
      this.postBill.lifecycleStatus = 'complementary';
      this.postBill.status = 'unpaid';
      this.postBill.iscomplementary = true;
      this.postBill.complementaryreason = this.compReason.trim();
      this.postBill.paymentmode = '';
      this.postBill.paidamount = 0;
      this.postBill.notes = '';
      next();
    };
    if (!this.compPin) { done(); return; }
    if (!this.compApproval.approverId || !this.compApproval.pin) { this.alertService.showAlert('Manager approval', 'Choose the manager and enter the PIN'); return; }
    this.dinein.verifyPin(this.compApproval.approverId, this.compApproval.pin).subscribe({
      next: () => done(),
      error: (e: any) => this.alertService.showAlert('Manager approval', e?.error?.message || 'Wrong PIN'),
    });
  }

  // Two-mode payments: [first mode, second mode] as shown to the cashier, and the mode saved on the bill.
  private readonly splitModes: Record<string, { first: string; second: string; saved: string }> = {
    cash_upi: { first: 'Cash', second: 'UPI', saved: 'cash+upi' },
    cash_card: { first: 'Cash', second: 'Card', saved: 'cash+card' },
    upi_card: { first: 'UPI', second: 'Card', saved: 'upi+card' },
  };

  /** Second mode ('UPI' / 'Card') of a two-mode payment, '' for any other mode. */
  splitOther(mode: string): string {
    return this.splitModes[mode]?.second ?? '';
  }

  /** Label of the first amount box: 'Cash received', or 'UPI amount' for UPI + Card. */
  firstLabel(mode: string): string {
    const first = this.splitModes[mode]?.first;
    return !first || first === 'Cash' ? 'Cash received' : first + ' amount';
  }

  /** The payment mode saved on the bill: 'cash+upi' / 'cash+card' / 'upi+card' for a split, else the mode itself. */
  private splitSavedMode(mode: string): string {
    return this.splitModes[mode]?.saved ?? mode;
  }

  /** First part sent with the bill: only for a two-mode bill. */
  private get firstPartForSave(): number | null {
    return /^(cash\+upi|cash\+card|upi\+card)$/.test(this.postBill.paymentmode || '') ? (this.postBill.firstpart ?? null) : null;
  }

  private amt(v: any): number | null {
    return v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v);
  }

  private round2(v: number): number {
    return Math.round(v * 100) / 100;
  }

  // First amount typed (cash, or UPI for UPI + Card): the second part follows as "bill minus first"
  // until the cashier edits it.
  onCashTyped(mode: string, v: any) {
    this.cashReceived = v;
    if (!this.splitOther(mode) || this.otherTouched) return;
    const first = this.amt(v);
    this.otherPaid = first === null ? null : Math.max(this.round2(Number(this.postBill.totalAmount || 0) - first), 0);
  }

  onOtherTyped(v: any) {
    this.otherPaid = v;
    this.otherTouched = true;
  }

  // Amount received minus the bill: positive = balance to hand back, negative = still short.
  // Null for card / UPI only, or until an amount is typed. Wrapped so a balance of 0 still shows.
  balanceFor(mode: string): { value: number } | null {
    const split = !!this.splitOther(mode);
    if (mode !== 'cash' && !split) return null;
    const first = this.amt(this.cashReceived);
    const other = split ? this.amt(this.otherPaid) : null;
    if (first === null && other === null) return null;
    return { value: this.round2((first || 0) + (other || 0) - Number(this.postBill.totalAmount || 0)) };
  }

  // UPI + Card has no cash to hand back: more than the bill is shown as "More than bill".
  balanceText(b: number, mode: string): string {
    if (b < 0) return 'Short by ₹' + (-b).toFixed(2);
    return mode === 'upi_card' && b > 0 ? 'More than bill by ₹' + b.toFixed(2) : 'Balance ₹' + b.toFixed(2);
  }

  // Checks the amounts cover the bill and gives the note saved on the bill. Returns null (after a
  // message) when they do not. A two-mode payment is saved as mode 'cash+upi' / 'cash+card' / 'upi+card'
  // with the first mode's part (bill minus the second part; for cash, the cash kept) in
  // postBill.firstpart, so the payment-wise report can count each part under its own mode.
  private cashPaymentNote(mode: string): string | null {
    const split = this.splitModes[mode];
    const b = this.balanceFor(mode);
    this.postBill.firstpart = null;
    if (split && b === null) {
      this.alertService.showAlert('Payment', `Enter the ${split.first} and ${split.second} amounts`);
      return null;
    }
    const total = Number(this.postBill.totalAmount || 0);
    const otherAmt = this.amt(this.otherPaid) || 0;
    if (split && otherAmt > total) {
      this.alertService.showAlert('Payment', `${split.second} amount is more than the bill amount`);
      return null;
    }
    if (b !== null && b.value < 0) {
      this.alertService.showAlert('Payment', `Amount received is short by ${(-b.value).toFixed(2)}`);
      return null;
    }
    if (mode === 'upi_card' && b !== null && b.value > 0) {
      this.alertService.showAlert('Payment', `UPI + Card is more than the bill by ${b.value.toFixed(2)}`);
      return null;
    }
    if (split) this.postBill.firstpart = this.round2(total - otherAmt);
    if (b === null) return '';
    const first = (this.amt(this.cashReceived) || 0).toFixed(2);
    const change = split?.first === 'Cash' || mode === 'cash' ? `, change ${b.value.toFixed(2)}` : '';
    return split
      ? `${split.first} ${first} + ${split.second} ${otherAmt.toFixed(2)}${change}`
      : `Cash received ${first}${change}`;
  }

  // Puts the popup's payment on the bill as paid. Returns false (with a message) when the amount is short.
  applyInlinePayment(): boolean {
    const cashNote = this.cashPaymentNote(this.payMode);
    if (cashNote === null) return false;
    const ref = (this.payRef || '').trim();
    this.postBill.lifecycleStatus = 'finalized';
    this.postBill.status = 'paid';
    this.postBill.iscomplementary = false;
    this.postBill.complementaryreason = '';
    this.postBill.paymentmode = this.splitSavedMode(this.payMode);
    this.postBill.paidamount = this.postBill.totalAmount;
    this.postBill.notes =
      cashNote
        ? cashNote
        : ref
          ? `${this.payMode === 'card' ? 'Card' : 'UPI'} ref ${ref}`
          : '';
    return true;
  }

  createBillDirectly() {
    let outputParams = {
      customerid: 0,
      name: this.selectedcustomername,
      contactnumber: this.selectedcustomerphoneno,
      email: this.selectedcustomeremail || '',
      address: this.selectedcustomeraddress,
      branchid: 1,
      outletid: 1,
    };   

    if (this.selectedcustomerid || !this.selectedcustomername) {     
      this.setNewOrderDirectly().subscribe({
        next: (res: any) => {         
          if (res?.data?.orderid) {
            let customSingleOrders = {
              orderid: res.data.orderid,
              flag: true,
            };
            this.postBill.orders.push(customSingleOrders);
            this.updateBillId > 0 ? this.updateNewBill(this.updateBillId) : this.setNewBill();
          }
        },
        error: async (err: any) => {
          this.alertService.showAlert('Error', err.error.message);
          await this.refreshData();         
        },
      });
    } else {
      this.query
        .addCustomer(outputParams)
        .pipe(
          switchMap((customerRes: any) => {
            this.selectedcustomerid = customerRes.data.customerid;
            return this.setNewOrderDirectly();
          }),
        )
        .subscribe({
          next: (res: any) => {
            if (res?.data?.orderid) {
              let customSingleOrders = {
                orderid: res.data.orderid,
                flag: true,
              };
              this.postBill.orders.push(customSingleOrders);
              this.updateBillId > 0 ? this.updateNewBill(this.updateBillId) : this.setNewBill();
            }
          },
          error: async (err: any) => {
            this.alertService.showAlert('Error', err.error.message);
            await this.refreshData();
          },
        });
    }
  }

  setNewOrderDirectly(): Observable<any> {
    this.selectedwaiterid = localStorage.getItem('userid');

    if (!this.postBill.orders.length) {
      this.alertService.showAlert(
        'Failed',
        'Please select items to add to the order',
      );

      return of({});
    }    
    let orderDetail = this.postBill.orders[this.postBill.orders.length - 1];
    console.log(orderDetail, 'set-new-orderDetail');
    if (orderDetail.orderid) {
      this.alertService.showAlert(
        'Failed',
        'Please select items to add to the order',
      );
      return of({}); 
    }
    // Prevent duplicate order creation
    orderDetail.customerid = this.selectedcustomerid || 0;
    orderDetail.waiterid = this.selectedwaiterid || 0;
    orderDetail.timedate = new Date().toISOString(); // when the KOT is sent, not when the first item was added
    orderDetail.comments = this.inputComment;
    return this.query.setOrderList(orderDetail);
  }

  handleSelectOption(key: string): void {
    let getTabOption = this.miniTabOption[key];

    Object.keys(this.miniTabOption).forEach((k) => {
      this.miniTabOption[k] = false;
    });

    this.miniTabFlag = !getTabOption;
    this.miniTabOption[key] = !getTabOption;
  }

  async getOrderReport(fromDate: Date, toDate: Date, status: any) {
    let convertFromDate = fromDate.toISOString().split('T')[0];
    let convertToDate = toDate.toISOString().split('T')[0];
    // MakeworkPeriodOpen: "today" is the open work period's date, so its bills stay listed after midnight.
    const wpDate = await this.wp.keepOpenDate();
    if (wpDate) {
      convertFromDate = wpDate;
      convertToDate = wpDate;
    }

    let getObject = {
      fromDate: convertFromDate,
      toDate: convertToDate,
      orderTypeId: this.typeId,
      status: status,
    };

    const requestedTypeId = this.typeId;
    this.query.getShortBillForReport(getObject).subscribe({
      next: (res: any) => {
        // Ignore a late reply for a screen the user already left.
        if (requestedTypeId != this.typeId) return;
        this.getAllOrderlist = res.data;
        console.log(this.getAllOrderlist, 'get-all-order-list');
      },
      error: (err: any) => {},
    });
  }


  async refreshData(): Promise<void> {
    await this.resetPostBill();
    await this.getOrderReport(new Date(), new Date(), 'all');
    await this.getOrderByTable(this.tableId, this.typeId);
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }
}
