import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, shareReplay } from 'rxjs';
import { AppSettings } from '../constants/Appsettings';

// Dine-in seat + party flow (API: Dinein, Quotations, Orders/CancelLine, Bill/FinalizeQuotation ...).
@Injectable({ providedIn: 'root' })
export class DineinService {
  constructor(private http: HttpClient) {}

  private get api(): string { return AppSettings.apiUrl; }

  private settings$?: Observable<any>;

  /** SeatOrderingSettings from the API (cached for the session). */
  settings(): Observable<any> {
    if (!this.settings$) {
      this.settings$ = this.http.get(this.api + 'Dinein/Settings').pipe(shareReplay(1));
    }
    return this.settings$;
  }

  clearCache(): void { this.settings$ = undefined; }

  // ---------------------------------------------------------------- board + parties
  board(all = false): Observable<any> { return this.http.get(this.api + 'Dinein/Board', { params: { all } }); }
  parties(mine = false): Observable<any> { return this.http.get(this.api + 'Dinein/Parties', { params: { mine } }); }
  party(id: number): Observable<any> { return this.http.get(this.api + 'Dinein/Parties/' + id); }
  createParty(body: { seatIds: number[]; customerId?: number; customerName?: string; phone?: string; notes?: string }): Observable<any> {
    return this.http.post(this.api + 'Dinein/Parties', body);
  }
  updateParty(id: number, body: any): Observable<any> { return this.http.post(this.api + `Dinein/Parties/${id}/Update`, body); }
  addSeats(id: number, seatIds: number[]): Observable<any> { return this.http.post(this.api + `Dinein/Parties/${id}/AddSeats`, { seatIds }); }
  moveSeat(id: number, fromSeatId: number, toSeatId: number): Observable<any> {
    return this.http.post(this.api + `Dinein/Parties/${id}/MoveSeat`, { fromSeatId, toSeatId });
  }
  transferSeat(id: number, seatId: number, toPartyId: number): Observable<any> {
    return this.http.post(this.api + `Dinein/Parties/${id}/TransferSeat`, { seatId, toPartyId });
  }
  releaseSeat(id: number, seatId: number): Observable<any> { return this.http.post(this.api + `Dinein/Parties/${id}/ReleaseSeat`, { seatId }); }
  closeParty(id: number): Observable<any> { return this.http.post(this.api + `Dinein/Parties/${id}/Close`, {}); }
  addTempSeat(tableId: number): Observable<any> { return this.http.post(this.api + `Dinein/Tables/${tableId}/TempSeat`, {}); }

  // ---------------------------------------------------------------- ordering
  /** Open orders of a party, in the same shape as Orders/GetOrderByTable (the order screen reads it). */
  partyOrders(partyId: number): Observable<any> {
    return this.http.get(this.api + 'Orders/GetOrderByTable', { params: { tableID: 0, partyId } });
  }
  /** Sends a KOT round for the party (Orders/CreateOrder with partyid, per-line seat + note). */
  sendKot(body: any): Observable<any> { return this.http.post(this.api + 'Orders/CreateOrder', body); }
  cancelLine(body: { orderDetailId: number; qty: number; reasonId?: number | null; note?: string; approverId?: number | null; approverPin?: string }): Observable<any> {
    return this.http.post(this.api + 'Orders/CancelLine', body);
  }
  reprintKot(orderId: number): Observable<any> { return this.http.post(this.api + `Orders/${orderId}/ReprintKOT`, {}); }

  // ---------------------------------------------------------------- masters
  cancelReasons(all = false): Observable<any> { return this.http.get(this.api + 'Dinein/CancelReasons', { params: { all } }); }
  saveCancelReason(body: any): Observable<any> { return this.http.post(this.api + 'Dinein/CancelReasons', body); }
  captainTables(): Observable<any> { return this.http.get(this.api + 'Dinein/CaptainTables'); }
  assignTables(body: { userId: number; tableIds: number[]; shift?: string }): Observable<any> {
    return this.http.post(this.api + 'Dinein/CaptainTables', body);
  }
  approvers(): Observable<any> { return this.http.get(this.api + 'Dinein/Approvers'); }
  setPin(userId: number, pin: string): Observable<any> { return this.http.post(this.api + 'Dinein/ManagerPin', { userId, pin }); }
  verifyPin(approverId: number, pin: string): Observable<any> { return this.http.post(this.api + 'Dinein/VerifyPin', { approverId, pin }); }

  // ---------------------------------------------------------------- club bills
  preview(partyIds: number[], discountId?: number | null, customDiscount?: number | null): Observable<any> {
    return this.http.post(this.api + 'Quotations/Preview', { partyIds, discountId, customDiscount });
  }
  createQuote(body: { partyIds: number[]; discountId?: number | null; customDiscount?: number | null; notes?: string }): Observable<any> {
    return this.http.post(this.api + 'Quotations', body);
  }
  updateQuote(id: number, body: any): Observable<any> { return this.http.post(this.api + `Quotations/${id}/Update`, body); }
  voidQuote(id: number): Observable<any> { return this.http.post(this.api + `Quotations/${id}/Void`, {}); }
  openQuotes(): Observable<any> { return this.http.get(this.api + 'Quotations/Open'); }
  quote(id: number): Observable<any> { return this.http.get(this.api + 'Quotations/' + id); }
  quoteText(id: number): Observable<any> { return this.http.get(this.api + `Quotations/${id}/Text`); }
  split(id: number, body: { lines?: { orderDetailId: number; qty: number }[]; seatIds?: number[]; targetQuotationId: number }): Observable<any> {
    return this.http.post(this.api + `Quotations/${id}/Split`, body);
  }
  finalize(id: number, body: any): Observable<any> { return this.http.post(this.api + `Bill/FinalizeQuotation/${id}`, body); }
  partyBills(): Observable<any> { return this.http.get(this.api + 'Bill/PartyBills'); }
  changePaymentMode(billId: number, body: any): Observable<any> { return this.http.post(this.api + `Bill/${billId}/ChangePaymentMode`, body); }
  paymentModeChanges(fromDate: string, toDate: string): Observable<any> {
    return this.http.get(this.api + 'Bill/PaymentModeChanges', { params: { fromDate, toDate } });
  }
  reprintBill(billId: number): Observable<any> { return this.http.post(this.api + `Bill/${billId}/Reprint`, {}); }

  // ---------------------------------------------------------------- reports
  cancellations(params: any): Observable<any> { return this.http.get(this.api + 'Dinein/Reports/Cancellations', { params }); }
  audit(params: any): Observable<any> { return this.http.get(this.api + 'Dinein/Audit', { params }); }
}
