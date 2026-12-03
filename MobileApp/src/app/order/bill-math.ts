// Browser estimate of the bill while items are not sent yet — the web order screen's previewTotals(),
// itself the same steps as the API's BillCalculator.Compute (taxes -> discount -> extra charges, each on
// the running total; the total rounded to a whole rupee). Saved orders always use the server's amounts.

export interface Totals {
  subtotal: number;
  tax: number;
  discount: number;
  extraamount: number;
  total: number;
  /** Discounts applied: { discountname, amount }. */
  discounts?: { discountname: string; amount: number }[];
}

/** One bill line for the tax: its amount (qty x price) and its item's tax (item master: tax % + inclusive). */
export interface BillLine {
  amount: number;
  taxpercent: number;
  taxinclusive: boolean;
}

// Item-wise tax, as the API: inclusive = taken out of the line's amount, exclusive = added on top;
// an item without a tax % is not taxed. Then discount, then extra charges, each on the running total.
// Discounts, as the API: every active discount (not "customize") whose range fits the bill amount after tax,
// each on that amount, adding up; plus the typed "customize" amount; never more than the bill amount.
export function previewTotals(
  lines: BillLine[], discountList: any[], customDiscount: number, extraList: any[], typeId: number,
): Totals {
  let net = 0;
  let taxSum = 0;
  for (const l of lines) {
    const amount = Number(l.amount) || 0;
    const rate = Number(l.taxpercent) || 0;
    if (rate > 0 && amount) {
      const t = l.taxinclusive ? amount - amount / (1 + rate / 100) : (amount * rate) / 100;
      net += l.taxinclusive ? amount - t : amount;
      taxSum += t;
    } else {
      net += amount;
    }
  }
  let running = net + taxSum;
  const out: Totals = { subtotal: parseFloat(net.toFixed(2)), tax: parseFloat(taxSum.toFixed(2)), discount: 0, extraamount: 0, total: 0 };

  const billAmount = running;
  let discountTotal = 0;
  const applied: { discountname: string; amount: number }[] = [];
  for (const d of discountList || []) {
    if (d.active === false || d.discountname == 'customize') continue;
    const inRange = d.discountrangestatus ? d.discountfrom <= billAmount && d.discountto >= billAmount : true;
    if (!inRange || billAmount <= 0) continue;
    const amt = d.discounttype == 'percentage' ? (billAmount * d.discountrate) / 100 : d.discounttype == 'flat' ? Number(d.discountrate) : 0;
    if (!(amt > 0)) continue;
    discountTotal += amt;
    applied.push({ discountname: d.discountname, amount: parseFloat(amt.toFixed(2)) });
  }
  const custom = Number(customDiscount) || 0;
  if (custom > 0) {
    discountTotal += custom;
    applied.push({ discountname: 'Custom', amount: custom });
  }
  discountTotal = Math.min(discountTotal, Math.max(billAmount, 0));
  running -= discountTotal;
  out.discount = parseFloat(discountTotal.toFixed(2));
  out.discounts = applied;

  if (extraList.length && running) {
    let extra = 0;
    for (const x of extraList) {
      if (typeId != x.ordertypeid) continue;
      const inRange = x.extrachargestatus ? x.extrachargefrom <= running && x.extrachargeto >= running : true;
      if (!inRange) continue;
      let e = 0;
      if (x.extrachargetype === 'percentage') e = (running * x.extrachargerate) / 100;
      else if (x.extrachargetype === 'flat') e = x.extrachargerate;
      if (e) {
        running += Number(e) || 0;
        extra += Number(e) || 0;
      }
    }
    out.extraamount = parseFloat(extra.toFixed(2));
  }

  out.total = parseFloat(running.toFixed());
  return out;
}

export function discountLabel(d: any): string {
  if (d.discountname == 'customize') return 'Custom amount';
  const value = d.discounttype == 'percentage' ? `${Number(d.discountrate)}%` : `₹${Number(d.discountrate)}`;
  const range = d.discountrangestatus ? ` (bills ₹${Number(d.discountfrom)}–₹${Number(d.discountto)})` : '';
  return `${d.discountname} · ${value}${range}`;
}

/** Customers match on the phone number only (digits; last 10 when both have 10+). */
export function samePhone(a: any, b: any): boolean {
  const x = String(a ?? '').replace(/\D/g, ''), y = String(b ?? '').replace(/\D/g, '');
  if (x.length < 6 || y.length < 6) return false;
  return x.length >= 10 && y.length >= 10 ? x.slice(-10) === y.slice(-10) : x === y;
}
