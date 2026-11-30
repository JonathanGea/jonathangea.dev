import { itemTotal } from './bill';
import { readReceipt } from './receipt';

describe('readReceipt', () => {
  it('reads the six items, modifier, service fee, and total from the reported receipt format', () => {
    const { receipt, printedSubtotal, merchantName } = readReceipt(`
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
    expect(merchantName).toBe('Imah Baduy');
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
    const { receipt, printedSubtotal, merchantName } = readReceipt(`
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
    expect(merchantName).toBe('');
    expect(receipt.items.map(entry => [entry.name, itemTotal(entry)])).toEqual([
      ['Kopi susu', 25_000],
      ['Nasi goreng', 35_000],
    ]);
    expect(printedSubtotal).toBe(60_000);
    expect(receipt.voucher).toBe(5_000);
    expect(receipt.expected).toBe(55_000);
  });

  it('ignores the receipt label, address, date, and order info when reading the merchant', () => {
    const { merchantName, receipt } = readReceipt(`
STRUK PEMBAYARAN
Jl. Mawar 12
28 November 2026 12:22
  Kopi   Dari Tani |
MAKAN DI TEMPAT - MEJA M7
Es kopi susu 32.000
Total 32.000`);
    expect(merchantName).toBe('Kopi Dari Tani');
    expect(receipt.items.map(entry => entry.name)).toEqual(['Es kopi susu']);
  });

  it('leaves the merchant blank when the receipt only has transaction details and items', () => {
    const { merchantName } = readReceipt('STRUK\nMEJA 5\nEs kopi susu 32.000\nTotal 32.000');
    expect(merchantName).toBe('');
  });

  it('reads a labeled merchant even when the name ends in digits and the items are missing', () => {
    expect(readReceipt('Nama Toko: Kopi 56\n28-11-2026 12:22').merchantName).toBe('Kopi 56');
  });

  it('recognizes alternate discount labels and common deduction formats', () => {
    for (const line of [
      'Total Diskon:Rp5.000',
      'POTONGAN HARGA -Rp 5.000',
      'DISC. (Rp5.000)',
      'Voucher Rp5.000-',
      'DI5K0N − 5.000',
      'Promo 10%\n\n(Rp 5.000)',
    ]) {
      const { receipt } = readReceipt(`Kopi 50.000\nSubtotal 50.000\n${line}\nTotal 45.000`);
      expect(receipt.voucher).withContext(line).toBe(5_000);
      expect(receipt.items.length).withContext(line).toBe(1);
      expect(receipt.expected).withContext(line).toBe(45_000);
    }
  });

  it('assigns an explicit menu discount and avoids counting the printed discount total twice', () => {
    const { receipt } = readReceipt(`
Nasi goreng 50.000
Diskon menu (Rp5.000)
Kopi 20.000
Subtotal 65.000
Potongan (Rp2.000)
Total Diskon Rp7.000
Total 63.000`);
    expect(receipt.items.map(itemTotal)).toEqual([45_000, 20_000]);
    expect(receipt.items[0].discount).toBe(5_000);
    expect(receipt.voucher).toBe(2_000);
    expect(receipt.expected).toBe(63_000);
  });

  it('does not infer a rupiah amount from a percentage alone', () => {
    const { receipt } = readReceipt('Kopi 50.000\nSubtotal 50.000\nDiskon 10%\nTotal 45.000');
    expect(receipt.voucher).toBe(0);
    expect(receipt.expected).toBe(45_000);
  });
});
