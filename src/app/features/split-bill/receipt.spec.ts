import { itemTotal } from './bill';
import { readReceipt } from './receipt';

describe('readReceipt', () => {
  it('reads the six items, modifier, service fee, and total from the reported receipt format', () => {
    const { receipt, printedSubtotal } = readReceipt(`
Imah Baduy
MAKAN DITEMPAT - MEJA M7
28-11-2026 12:22
Pesanan : 1234567
Pelayan : Pelayan
Pelanggan: KASIR ****1234
Telepon : -
Sop iga                          104.000
2 nasi putih                      20.000
1 paket lodeh                     43.000
1 tempe mendoan                   20.000
*big                              20.000
1 lemon tea                       25.000
Lemon Grass Tea                   25.000
Subtotal                         257.000
Biaya Layanan                      1.000
TOTAL (6 ITEM)                   258.000
BELUM DIBAYAR                    258.000
Rsvp 080000000000
OPAPER APP`);
    expect(receipt.items.map(entry => [entry.name, entry.quantity, itemTotal(entry)])).toEqual([
      ['Sop iga', 1, 104_000],
      ['nasi putih', 2, 20_000],
      ['paket lodeh', 1, 43_000],
      ['tempe mendoan (big)', 1, 40_000],
      ['lemon tea', 1, 25_000],
      ['Lemon Grass Tea', 1, 25_000],
    ]);
    expect(printedSubtotal).toBe(257_000);
    expect(receipt.service).toBe(1_000);
    expect(receipt.expected).toBe(258_000);
  });

  it('reads prices on the next line and amounts split by OCR whitespace', () => {
    const { receipt, printedSubtotal } = readReceipt(`
Kopi susu
Rp 25 . 000
Nasi goreng x2
35 000
Subtotal
60.000
Diskon
- 5.000
BELUM DIBAYAR
55.000
TUNAI 100.000
KEMBALIAN 45.000`);
    expect(receipt.items.map(entry => [entry.name, itemTotal(entry)])).toEqual([
      ['Kopi susu', 25_000],
      ['Nasi goreng', 35_000],
    ]);
    expect(printedSubtotal).toBe(60_000);
    expect(receipt.voucher).toBe(5_000);
    expect(receipt.expected).toBe(55_000);
  });
});
