import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class StorageService {

  constructor() { }

  // Set a key-value pair in localStorage
  setItem(key: string, value: string): boolean {
    localStorage.setItem(key, value);
    return true;
  }

  // Get a value by key from localStorage
  getItem(key: string): string | null {
    return localStorage.getItem(key);
  }

  // Remove a key-value pair from localStorage
  removeItem(key: string): boolean {
    localStorage.removeItem(key);
    return true;
  }

  // Clear all localStorage
  clear(): boolean  {
    localStorage.clear();
    return true;
  }

  // Unsent orders saved on this device ("Save order" on the order screen), one per table / order type / party.
  private sameSlot(x: any, o: any): boolean {
    return (x.typeId ?? 0) == (o.typeId ?? 0)
      && (x.tableId ?? 0) == (o.tableId ?? 0)
      && (x.floorId ?? 0) == (o.floorId ?? 0)
      && (x.partyId ?? 0) == (o.partyId ?? 0)
      && (x.guest ?? null) == (o.guest ?? null);
  }

  private readOrders(): any[] {
    try {
      const stored = JSON.parse(localStorage.getItem('orderHistroy') || '[]');
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  }

  // flag true: save (replace) the order of that slot; false: remove it.
  setOrderDetail(orderObject: any, flag: boolean): Observable<any> {
    const ordersArray = this.readOrders().filter((x: any) => !this.sameSlot(x, orderObject));
    if (flag) ordersArray.push({ ...orderObject, savedAt: new Date().toISOString() });
    localStorage.setItem('orderHistroy', JSON.stringify(ordersArray));
    return of(true);
  }

  // The saved order of that slot, or null.
  getOrderDetail(orderObject: any): Observable<any> {
    return of(this.readOrders().find((x: any) => this.sameSlot(x, orderObject)) ?? null);
  }
}

