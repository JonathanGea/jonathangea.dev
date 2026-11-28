export interface Item {
  id: string;
  name: string;
  quantity: number;
  price: number;
  discount: number;
  portions: string[][];
}

export interface Bill {
  name: string;
  items: Item[];
  people: { id: string; name: string }[];
  payer: string;
  tax: number;
  service: number;
  voucher: number;
  other: number;
  expected: number | null;
  equal: boolean;
}

export const id = () => crypto.randomUUID();
const rupiah = new Intl.NumberFormat('id-ID');
export const money = (amount: number) => 'Rp' + rupiah.format(amount);
export const item = (name = '', quantity = 1, price = 0): Item =>
  ({ id: id(), name, quantity, price, discount: 0, portions: [] });

export function newBill(): Bill {
  const payer = id();
  return {
    name: '', items: [], people: [{ id: payer, name: 'Saya' }], payer,
    tax: 0, service: 0, voucher: 0, other: 0, expected: null, equal: false,
  };
}

export const itemTotal = (entry: Item) => entry.quantity * entry.price - entry.discount;
export const subtotal = (bill: Bill) => bill.items.reduce((sum, entry) => sum + itemTotal(entry), 0);
export const total = (bill: Bill) => subtotal(bill) - bill.voucher + bill.tax + bill.service + bill.other;

export function allocate(amount: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  const magnitude = Math.abs(amount);
  const shares = weights.map(weight => magnitude * (sum ? weight / sum : 1 / weights.length));
  const rounded = shares.map(Math.floor);
  const left = magnitude - rounded.reduce((a, b) => a + b, 0);
  const order = shares.map((share, index) => ({ index, fraction: share - rounded[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order.slice(0, left)) rounded[index]++;
  return rounded.map(value => value * Math.sign(amount) || 0);
}

export function portions(entry: Item): string[][] {
  return Array.from({ length: entry.quantity }, (_, index) => entry.portions[index] ?? []);
}

export function breakdown(bill: Bill) {
  const lines = bill.items.map(entry => {
    const groups = portions(entry);
    const weights = bill.people.map(person => groups.reduce((sum, group) =>
      sum + (group.includes(person.id) ? 1 / group.length : 0), 0));
    weights.push(groups.filter(group => group.length === 0).length);
    const exact = weights.map(weight => itemTotal(entry) * weight / entry.quantity);
    return { entry, exact, amounts: allocate(itemTotal(entry), weights) };
  });

  const columns = [...bill.people, null];
  const subtotals = columns.map((_, index) => lines.reduce((sum, line) => sum + line.exact[index], 0));
  const baseTotal = subtotal(bill);
  let weights = subtotals;
  if (baseTotal === 0) weights = columns.map(person => person ? 1 : 0);

  // A proportional voucher reduces each exact subtotal by the same percentage.
  // Keep those proportions until the final total is rounded.
  const vouchers = allocate(bill.voucher, weights);
  const taxes = allocate(bill.tax, weights);
  const services = allocate(bill.service, weights);
  const extras = allocate(bill.other, weights);
  const amounts = allocate(total(bill), bill.equal ? bill.people.map(() => 1) : weights);

  return bill.people.map((person, index) => {
    const items = lines.flatMap(({ entry, amounts }) => {
      const assigned = entry.portions.filter(group => group.includes(person.id));
      if (!assigned.length) return [];
      const shared = assigned.filter(group => group.length > 1).length;
      const name = entry.name + ' ×' + assigned.length + (shared ? ' (' + shared + ' porsi bersama)' : '');
      return [{ id: entry.id, name, amount: amounts[index] }];
    });
    const displayed = items.reduce((sum, entry) => sum + entry.amount, 0)
      - vouchers[index] + taxes[index] + services[index] + extras[index];
    return {
      ...person, items, voucher: vouchers[index], tax: taxes[index], service: services[index],
      other: extras[index], rounding: amounts[index] - displayed, amount: amounts[index],
    };
  });
}
