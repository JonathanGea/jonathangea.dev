import { item, itemTotal, type Bill, type Item } from './bill';

type Receipt = Pick<Bill, 'items' | 'tax' | 'service' | 'voucher' | 'other' | 'expected'>;
type ReceiptReading = { receipt: Receipt; printedSubtotal: number | null; merchantName: string };
type Word = { text: string; bbox: { x0: number; y0: number; y1: number } };

const pricePattern = /(?:^|[\s:=])(\(?\s*[+\-−–]?\s*(?:Rp\.?\s*)?[+\-−–]?\s*\d+(?:\s*[.,]\s*[0-9Oo]+)*(?:\s+[0-9Oo]{3})*\s*(?:[\-−–]|\))?)$/i;
const discountLabel = /^(total\s+)?(?:di[s5]k[o0]n|disco(?:unt|n)|disc|voucher|promo|potongan|hemat|savings)\b\.?\s*(?:(item|menu|produk)\b)?/i;
const merchantLabel = /^(?:nama (?:toko|merchant)|merchant)\s*[:=]\s*(.+)$/i;
const writtenDate = /^\d{1,2}\s+(?:jan|feb|mar|apr|mei|may|jun|jul|agu|aug|sep|okt|oct|nov|des|dec)[a-z]*\.?\s+\d{4}\b/i;

function cleanMerchantName(text: string) {
  return text.replace(/^[|¦\s]+/, '').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function priceAtEnd(line: string) {
  if (/\s[x×]\s+\d{1,3}$/i.test(line)) return null;
  const match = line.match(pricePattern);
  if (!match) return null;
  const token = match[1];
  const unsigned = token.replace(/Rp\.?|[()+\-−–]/gi, '').trim()
    .replace(/\s*([.,])\s*/g, '$1').replace(/\s/g, '.');
  const whole = unsigned.replace(/[.,]\d{2}$/, '').replace(/[.,]/g, '').replace(/[oO]/g, '0');
  const value = Number(whole) * (/[(\-−–]/.test(token) ? -1 : 1);
  return Number.isSafeInteger(value) && Math.abs(value) <= 999_999_999
    ? { label: line.slice(0, match.index).trim(), value }
    : null;
}

function labelKind(label: string) {
  const clean = label.replace(/[:=]\s*$/, '').trim();
  if (/^(?:sub[\s-]*total|jumlah pesanan)(?:\s*\(.*\))?$/i.test(clean)) return 'subtotal';
  if (/^(?:grand\s*total|jumlah total|total(?: bayar| akhir| tagihan| belanja| pembayaran)?|amount due)(?:\s*(?:\(.*\)|\d+\s+items?))?$/i.test(clean)) return 'expected';
  if (/^(?:belum dibayar|sisa tagihan)\b/i.test(clean)) return 'due';
  if (/^(?:biaya (?:layanan|servis|service)|servis|service|layanan)\b/i.test(clean)) return 'service';
  if (/^(?:pajak|tax|ppn|pb1|pbjt)\b/i.test(clean)) return 'tax';
  const discount = clean.match(discountLabel);
  if (discount) return discount[1] ? 'discountTotal' : discount[2] ? 'itemDiscount' : 'voucher';
  if (/^(?:lainnya|other|rounding|pembulatan)\b/i.test(clean)) return 'other';
  if (merchantLabel.test(clean) || /^(?:www\.|https?:\/\/)/i.test(clean)
    || /^(?:cash|tunai|kembali|change|bayar|paid|kembalian|no\.?|tanggal|waktu|meja|makan\s+di\s*tempat|dine[ -]?in|take[ -]?away|pesanan|pelayan|pelanggan|telepon|telp|kasir|rsvp|opaper|bukti pembayaran|nota|invoice|struk|welcome|jl\.?|jln\.?|jalan|alamat|ruko|npwp)\b/i.test(clean)
    || /^(?:\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|[+\d\s-]{9,})/.test(clean)) return 'skip';
  return 'item';
}

export function readReceipt(text: string): ReceiptReading {
  const receipt: Receipt = { items: [], tax: 0, service: 0, voucher: 0, other: 0, expected: null };
  let printedSubtotal: number | null = null;
  let pending = '';
  let header = '';
  let pendingIsHeader = false;
  let foundAmount = false;
  let foundHeaderMetadata = false;
  let inTotals = false;
  let previousItem: Item | undefined;
  let itemDiscounts = 0;
  let printedDiscountTotal: number | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim().replace(/[|¦]+\s*$/, '');
    if (!line) {
      if (!discountLabel.test(pending)) pending = '';
      continue;
    }
    if (/^[-–—_=·.\s]+$/.test(line)) {
      pending = '';
      previousItem = undefined;
      continue;
    }
    const merchant = !foundAmount && line.match(merchantLabel)?.[1];
    if (merchant && /\p{L}{2}/u.test(merchant)) {
      header = cleanMerchantName(merchant);
      foundHeaderMetadata = true;
      pending = '';
      pendingIsHeader = false;
      continue;
    }
    const isWrittenDate = writtenDate.test(line);
    const price = isWrittenDate ? null : priceAtEnd(line);
    if (!price) {
      const kind = isWrittenDate ? 'skip' : labelKind(line);
      pending = kind !== 'skip' && /\p{L}/u.test(line) ? line : '';
      pendingIsHeader = !foundAmount && !header && /\p{L}{2}/u.test(pending) && kind === 'item'
        && !/^(?:terima kasih|thank you)\b/i.test(pending);
      if (pendingIsHeader) header = cleanMerchantName(pending);
      if (kind === 'skip' && header && !foundAmount) foundHeaderMetadata = true;
      if (kind === 'skip') previousItem = undefined;
      continue;
    }
    const amountUsesHeader = !price.label && pendingIsHeader;
    const label = price.label || pending;
    pending = '';
    if (!label || !/\p{L}/u.test(label)) continue;
    const kind = labelKind(label);
    const { value: amount } = price;
    const adjacentItem = previousItem;
    if (kind !== 'itemDiscount') previousItem = undefined;
    if (kind === 'skip') {
      if (header && !foundAmount) foundHeaderMetadata = true;
      continue;
    }
    if (!foundAmount && amountUsesHeader) header = '';
    foundAmount = true;
    if (kind === 'subtotal') {
      printedSubtotal = amount;
      inTotals = true;
    } else if (kind === 'expected' || kind === 'due') {
      if (amount >= 0 && (kind === 'expected' || receipt.expected === null)) receipt.expected = amount;
      inTotals = true;
    } else if (kind === 'itemDiscount') {
      const discount = Math.abs(amount);
      if (!inTotals && adjacentItem && discount <= itemTotal(adjacentItem)) {
        adjacentItem.discount += discount;
        itemDiscounts += discount;
      }
    } else if (kind === 'discountTotal') {
      printedDiscountTotal = Math.abs(amount);
    } else if (kind === 'voucher') {
      receipt.voucher += Math.abs(amount);
    } else if (kind !== 'item') {
      if (kind === 'other' || amount >= 0) receipt[kind] += amount;
    } else if (!inTotals && amount >= 0) {
      const prefix = label.match(/^(?:(\d+)\s*[x×]\s*|(\d+)\s+)(.+)$/i);
      const suffix = label.match(/^(.+?)\s+[x×]\s*(\d+)$/i);
      const quantity = Number(prefix?.[1] ?? prefix?.[2] ?? suffix?.[2] ?? 1);
      const name = (prefix?.[3] ?? suffix?.[1] ?? label).trim();
      if (quantity < 1 || quantity > 999 || !/\p{L}/u.test(name)) continue;
      const previous = receipt.items.at(-1);
      if (/^\*/.test(name) && previous) {
        const combined = previous.quantity * previous.price + amount;
        previous.name += ' (' + name.replace(/^\*\s*/, '') + ')';
        previous.price = Math.ceil(combined / previous.quantity);
        previous.discount += previous.price * previous.quantity - combined;
        previousItem = previous;
      } else {
        const entry = item(name, quantity, Math.ceil(amount / quantity));
        entry.discount = entry.price * quantity - amount;
        receipt.items.push(entry);
        previousItem = entry;
      }
    }
  }
  if (printedDiscountTotal !== null && receipt.voucher === 0) {
    receipt.voucher = Math.max(0, printedDiscountTotal - itemDiscounts);
  }
  return { receipt, printedSubtotal, merchantName: foundAmount || foundHeaderMetadata ? header : '' };
}

function layoutText(words: Word[]) {
  const middle = (word: Word) => (word.bbox.y0 + word.bbox.y1) / 2;
  const rows: Word[][] = [];
  for (const word of [...words].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.at(-1);
    const anchor = row?.[0];
    if (row && anchor && Math.abs(middle(word) - middle(anchor)) <=
      Math.min(word.bbox.y1 - word.bbox.y0, anchor.bbox.y1 - anchor.bbox.y0) * 0.45) {
      row.push(word);
    } else {
      rows.push([word]);
    }
  }
  return rows.map(row => row.sort((a, b) => a.bbox.x0 - b.bbox.x0).map(word => word.text).join(' ')).join('\n');
}

function reviewScore({ receipt, printedSubtotal }: ReceiptReading) {
  if (!receipt.items.length) return -100;
  const subtotal = receipt.items.reduce((sum, entry) => sum + entry.quantity * entry.price - entry.discount, 0);
  const total = subtotal + receipt.tax + receipt.service + receipt.other - receipt.voucher;
  return Math.min(receipt.items.length, 15)
    + (printedSubtotal === null ? 0 : subtotal === printedSubtotal ? 40 : -30)
    + (receipt.expected === null ? 0 : total === receipt.expected ? 60 : -30);
}

export async function scanReceipt(file: File, progress: (message: string) => void) {
  const { default: { createWorker, PSM } } = await import('tesseract.js');
  const assets = new URL('ocr/', document.baseURI).href;
  const worker = await new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    createWorker(['ind', 'eng'], 1, {
      workerPath: assets + 'worker.min.js',
      workerBlobURL: false,
      corePath: assets + 'core',
      langPath: assets + 'lang',
      errorHandler: reject,
      logger: ({ status, progress: fraction }) => {
        if (status === 'recognizing text') progress('Membaca struk… ' + Math.round(fraction * 100) + '%');
      },
    }).then(resolve, reject);
  });
  try {
    const candidates: (ReceiptReading & { text: string })[] = [];
    for (const mode of [PSM.AUTO, PSM.SINGLE_BLOCK, PSM.SPARSE_TEXT]) {
      await worker.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: '1' });
      const { data } = await worker.recognize(file, { rotateAuto: true }, { text: true, blocks: true });
      const words = data.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph =>
        paragraph.lines.flatMap(line => line.words))) ?? [];
      for (const text of [data.text, layoutText(words)]) {
        candidates.push({ ...readReceipt(text), text });
      }
      if (candidates.some(candidate => reviewScore(candidate) >= 60)) break;
    }
    return candidates.sort((a, b) => reviewScore(b) - reviewScore(a)
      || Number(!!b.merchantName) - Number(!!a.merchantName) || b.text.length - a.text.length)[0];
  } finally {
    await worker.terminate();
  }
}
