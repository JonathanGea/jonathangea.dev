import { item, type Bill } from './bill';

export async function scanReceipt(file: File) {
  const { default: { createWorker } } = await import('tesseract.js');
  const assets = new URL('ocr/', document.baseURI).href;
  const worker = await new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    createWorker(['ind', 'eng'], 1, {
      workerPath: assets + 'worker.min.js',
      workerBlobURL: false,
      corePath: assets + 'core',
      langPath: assets + 'lang',
      errorHandler: reject,
    }).then(resolve, reject);
  });
  try {
    return readReceipt((await worker.recognize(file)).data.text);
  } finally {
    await worker.terminate();
  }
}

export function readReceipt(text: string) {
  const receipt: Pick<Bill, 'items' | 'tax' | 'service' | 'voucher' | 'other' | 'expected'> =
    { items: [], tax: 0, service: 0, voucher: 0, other: 0, expected: null };
  for (const raw of text.split('\n')) {
    const match = raw.trim().match(/^(.+?)\s+(?:Rp\.?\s*)?(-?\d[\d.,]*)$/i);
    if (!match) continue;
    const label = match[1].trim();
    const amount = Number(match[2].replace(/[.,]\d{2}$/, '').replace(/[.,]/g, ''));
    if (!Number.isSafeInteger(amount) || Math.abs(amount) > 999_999_999) continue;

    if (/^subtotal\b|^(?:cash|tunai|kembali|change|bayar|paid|kembalian|no\.?\s|tanggal|meja)\b/i.test(label)) continue;
    if (/^(?:grand total|jumlah total|total(?: bayar| akhir| tagihan)?|amount due)\s*:?$/i.test(label)) {
      receipt.expected = amount;
    } else if (/^(?:pajak|tax|ppn|pb1)\b/i.test(label)) {
      receipt.tax += amount;
    } else if (/^(?:servis|service|layanan)\b/i.test(label)) {
      receipt.service += amount;
    } else if (/^(?:diskon|discount|voucher|promo)\b/i.test(label)) {
      receipt.voucher += Math.abs(amount);
    } else if (/^(?:lainnya|other|rounding|pembulatan)\b/i.test(label)) {
      receipt.other += amount;
    } else if (amount >= 0) {
      const prefix = label.match(/^(\d+)\s*[x×]\s*(.+)$/i);
      const suffix = label.match(/^(.+?)\s+[x×]\s*(\d+)$/i);
      const quantity = Number(prefix?.[1] ?? suffix?.[2] ?? 1);
      const name = prefix?.[2] ?? suffix?.[1] ?? label;
      if (quantity < 1 || quantity > 999 || !/\p{L}/u.test(name)) continue;
      const entry = item(name, quantity, Math.ceil(amount / quantity));
      entry.discount = entry.price * quantity - amount;
      receipt.items.push(entry);
    }
  }
  return receipt;
}
