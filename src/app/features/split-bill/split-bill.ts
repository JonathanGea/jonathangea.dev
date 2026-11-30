import { Component, Directive, ElementRef, Injector, afterNextRender, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { breakdown, item, itemTotal, money, newBill, portions, subtotal, total, type Bill, type Item, id } from './bill';
import { scanReceipt } from './receipt';

const DRAFT = 'tools.split-bill.v1';
type Person = Bill['people'][number];
type SavedDraft = { bill: Bill; step: number; savedPeople?: Person[]; scannedName?: string };
type ReceiptItem = Omit<Item, 'quantity' | 'price'> & { quantity: number | null; price: number | null };
type ReceiptDraft = Omit<Bill, 'items'> & { items: ReceiptItem[] };

@Directive({ selector: 'dialog[splitModal]' })
class SplitModal {
  private readonly dialog = inject(ElementRef<HTMLDialogElement>);
  ngAfterViewInit() { this.dialog.nativeElement.showModal(); }
}

@Component({
  imports: [FormsModule, NgTemplateOutlet, RouterLink, SplitModal],
  templateUrl: './split-bill.html',
  styleUrls: ['./split-bill.css', './split-bill-panels.css', './split-bill-receipt.css'],
})
export class SplitBill {
  readonly money = money;
  readonly itemTotal = itemTotal;
  readonly portions = portions;
  readonly fees = [
    { key: 'tax', label: 'Pajak' }, { key: 'service', label: 'Servis' },
    { key: 'voucher', label: 'Diskon / voucher struk' }, { key: 'other', label: 'Lainnya' },
  ] as const;
  readonly stepNames = ['Periksa struk', 'Pilih peserta', 'Bagi pesanan', 'Ringkasan tagihan'];
  private readonly injector = inject(Injector);
  private readonly avatarColors = ['mint', 'amber', 'lilac', 'sky'] as const;
  private scannedName = '';
  bill = newBill();
  savedPeople: Person[] = [];
  savedPersonToDelete: Person | null = null;
  managingSavedPeople = false;
  step = 0;
  active = '';
  personDraft: { id: string | null; name: string } | null = null;
  payerPicker = false;
  photo = '';
  photoExpanded = false;
  scanning = signal(false);
  notice = signal('');
  scanStatus = signal('');
  scanText = '';
  scanState: 'success' | 'review' | 'error' | null = null;
  receiptDraft: ReceiptDraft | null = null;
  editing: Item | null = null;
  shared: string[][] = [];
  equalPrompt = false;
  resetPrompt = false;
  onlyRemaining = false;
  copyFallback = '';
  private revision = signal(0);

  constructor() {
    try {
      const saved = localStorage.getItem(DRAFT);
      if (saved) {
        const draft = JSON.parse(saved) as SavedDraft;
        this.bill = draft.bill;
        this.step = draft.step;
        this.scannedName = draft.scannedName ?? '';
        // Older drafts kept only the people on the active bill.
        this.savedPeople = draft.savedPeople ?? draft.bill.people
          .filter((person, index) => index !== 0 || person.name !== 'Saya')
          .map(person => ({ ...person }));
      }
    } catch {
      this.bill = newBill();
      this.step = 0;
      this.savedPeople = [];
    }
    this.active = this.bill.payer;
    effect(() => {
      this.revision();
      try {
        localStorage.setItem(DRAFT, JSON.stringify({
          bill: this.bill, step: this.step, savedPeople: this.savedPeople, scannedName: this.scannedName,
        } satisfies SavedDraft));
      } catch {
        this.notice.set('Draf tidak bisa disimpan di perangkat ini.');
      }
    });
  }

  get otherPeople() { return this.bill.people.filter(person => person.id !== this.bill.payer); }
  get portionProgress() {
    return this.bill.equal ? 'Dibagi rata' : (this.count - this.remaining) + ' dari ' + this.count + ' porsi terbagi';
  }
  get reviewedBill() { return this.receiptDraft ?? this.bill; }
  get nameFromReceipt() { return !!this.scannedName && this.reviewedBill.name === this.scannedName; }
  get subtotal() { return subtotal(this.billWithEdits()); }
  get total() { return total(this.billWithEdits()); }
  get difference() {
    const expected = this.reviewedBill.expected;
    return expected === null ? 0 : Math.abs(expected - this.total);
  }
  get activeSubtotal() {
    return this.result.find(person => person.id === this.active)?.items
      .reduce((sum, entry) => sum + entry.amount, 0) ?? 0;
  }
  get activePortionCount() {
    return this.bill.items.reduce((sum, entry) => sum + this.ownedPortions(entry), 0);
  }
  get count() { return this.bill.items.reduce((sum, entry) => sum + entry.quantity, 0); }
  get remaining() { return this.bill.items.reduce((sum, entry) => sum + this.unassigned(entry), 0); }
  get result() { return breakdown(this.bill); }
  get balanced() { return this.difference === 0; }
  get validDetails() {
    const bill = this.reviewedBill;
    return bill.items.every(entry => entry.name.trim() && (this.editedItemTotal(entry) ?? -1) >= 0)
      && bill.voucher <= this.subtotal && this.total >= 0;
  }
  get valid() { return this.reviewedBill.items.length > 0 && this.validDetails; }
  get validPeople() { return this.bill.people.every(person => person.name.trim()); }
  get ready() {
    return this.valid && this.balanced && this.bill.people.length > 1 && this.validPeople &&
      (this.bill.equal || this.remaining === 0);
  }

  save() {
    this.copyFallback = '';
    this.revision.update(value => value + 1);
  }

  number(value: number | null, min = 0, max = 999_999_999) {
    return Math.min(max, Math.max(min, Math.trunc(value ?? 0)));
  }

  editedItemTotal(entry: ReceiptItem) {
    const { quantity, price } = entry;
    if (quantity === null || !Number.isInteger(quantity) || quantity < 1 || quantity > 999 ||
      price === null || !Number.isInteger(price) || price < 0 || price > 999_999_999) return null;
    return itemTotal({ ...entry, quantity, price });
  }

  private billWithEdits(): Bill {
    const draft = this.receiptDraft;
    if (!draft) return this.bill;
    return {
      ...draft,
      items: draft.items.map(entry => ({ ...entry, quantity: entry.quantity ?? 0, price: entry.price ?? 0 })),
    };
  }

  editReceipt(section: 'menu' | 'fees' = 'menu') {
    this.receiptDraft ??= structuredClone(this.bill);
    if (section === 'menu' && !this.receiptDraft.items.length) this.addItem();
    afterNextRender(() => {
      const editor = document.getElementById(section === 'menu' ? 'receipt-items-editor' : 'receipt-fees-editor');
      editor?.querySelector('input')?.focus();
    }, { injector: this.injector });
  }

  updateBillName(name: string) {
    if (!this.receiptDraft && name !== this.bill.name) this.scannedName = '';
    this.reviewedBill.name = name;
    if (!this.receiptDraft) this.save();
  }

  addItem() {
    this.receiptDraft?.items.push(item());
  }

  removeItem(entry: ReceiptItem) {
    if (this.receiptDraft) this.receiptDraft.items = this.receiptDraft.items.filter(line => line !== entry);
  }

  saveReceipt() {
    if (!this.receiptDraft || !this.validDetails) return;
    const nextBill = this.billWithEdits();
    for (const entry of nextBill.items) {
      entry.portions = entry.portions.slice(0, entry.quantity);
    }
    if (nextBill.name !== this.bill.name) this.scannedName = '';
    this.bill = nextBill;
    this.receiptDraft = null;
    if (this.photo) {
      this.scanState = null;
      this.scanStatus.set('Rincian diperbarui. Cocokkan dengan foto struk sebelum konfirmasi.');
    }
    this.save();
  }

  async scan(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.scanning() || this.receiptDraft) return;
    this.releasePhoto();
    this.photo = URL.createObjectURL(file);
    this.scanning.set(true);
    this.scanStatus.set('Menyiapkan pemindai struk…');
    try {
      const { receipt, text, printedSubtotal, merchantName } = await scanReceipt(file, message => this.scanStatus.set(message));
      if (!this.photo) return;
      this.scanText = text.trim();
      if (merchantName && (!this.bill.name.trim() || this.nameFromReceipt)) {
        this.bill.name = this.scannedName = merchantName;
        this.save();
      }
      if (!receipt.items.length) {
        this.scanState = 'review';
        this.scanStatus.set(this.scanText
          ? 'Teks terbaca, tetapi menu belum bisa disusun. Lihat hasil baca atau isi rincian manual.'
          : 'Teks struk belum terbaca. Coba foto ulang dengan struk memenuhi bingkai.');
        return;
      }
      Object.assign(this.bill, receipt, { equal: false });
      const matchesSubtotal = printedSubtotal === null || printedSubtotal === this.subtotal;
      const verified = matchesSubtotal && this.balanced && receipt.expected !== null;
      this.scanState = verified ? 'success' : 'review';
      if (!matchesSubtotal) {
        this.scanStatus.set('Subtotal hasil baca berbeda dari subtotal struk (' + money(printedSubtotal!) + '). Periksa rincian.');
      } else if (!verified) {
        this.scanStatus.set(receipt.expected === null
          ? 'Menu ditemukan. Total belum terbaca. Periksa harga dan isi total yang tercetak.'
          : 'Menu ditemukan. Periksa harga dan total terhadap foto sebelum melanjutkan.');
      } else {
        this.scanStatus.set('Periksa nama menu, jumlah porsi, dan biaya sebelum melanjutkan.');
      }
      this.save();
    } catch {
      if (this.photo) {
        this.scanState = 'error';
        this.scanStatus.set('Pemindai gagal memproses foto. Coba unggah JPG atau PNG, atau isi rincian manual.');
      }
    } finally {
      this.scanning.set(false);
    }
  }

  private releasePhoto() {
    if (this.photo) URL.revokeObjectURL(this.photo);
    this.photo = '';
    this.photoExpanded = false;
    this.scanText = '';
    this.scanState = null;
    this.scanStatus.set('');
  }

  ngOnDestroy() { this.releasePhoto(); }

  go(step: number) {
    if (this.scanning()) return;
    if (step === 1 && this.step === 0) {
      if (this.receiptDraft || !this.valid || !this.balanced) return;
      this.releasePhoto();
    }
    if (step === 2 && this.bill.people.length < 2) return;
    this.step = step;
    this.managingSavedPeople = false;
    this.notice.set('');
    this.save();
    document.getElementById('split-title')?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  reset() {
    this.bill = newBill();
    this.scannedName = '';
    this.receiptDraft = null;
    this.active = this.bill.payer;
    this.personDraft = null;
    this.resetPrompt = false;
    this.onlyRemaining = false;
    this.releasePhoto();
    this.go(0);
  }

  editPerson(personId: string | null = null) {
    this.personDraft = {
      id: personId,
      name: personId ? this.personName(personId) : '',
    };
  }

  savePerson() {
    const draft = this.personDraft;
    if (!draft?.name.trim()) return;
    const existing = this.bill.people.find(person => person.id === draft.id);
    const name = draft.name.trim();
    if (existing) {
      existing.name = name;
      const saved = this.savedPeople.find(person => person.id === existing.id);
      if (saved) saved.name = name;
    } else {
      const person = { id: id(), name };
      this.savedPeople.push(person);
      this.bill.people.push({ ...person });
    }
    this.personDraft = null;
    this.save();
  }

  choosePayer(personId: string) {
    this.bill.payer = personId;
    this.payerPicker = false;
    this.save();
  }

  avatarColor(personId: string) {
    const index = this.savedPeople.findIndex(person => person.id === personId) + 1;
    return this.avatarColors[index % this.avatarColors.length];
  }

  isIncluded(personId: string) {
    return this.bill.people.some(person => person.id === personId);
  }

  setIncluded(person: Person, included: boolean) {
    if (!included) {
      this.excludePerson(person.id);
    } else if (!this.isIncluded(person.id)) {
      this.bill.people.push({ ...person });
      this.save();
    }
  }

  deleteSavedPerson() {
    const person = this.savedPersonToDelete;
    if (!person) return;
    this.savedPeople = this.savedPeople.filter(entry => entry.id !== person.id);
    if (!this.savedPeople.length) this.managingSavedPeople = false;
    this.savedPersonToDelete = null;
    this.notice.set(person.name + ' dihapus dari anggota tersimpan.');
    this.save();
  }

  excludePerson(person: string) {
    if (person === this.bill.payer) return;
    this.bill.people = this.bill.people.filter(entry => entry.id !== person);
    for (const entry of this.bill.items) entry.portions = entry.portions.map(group => group.filter(member => member !== person));
    if (this.active === person) this.active = this.bill.payer;
    this.personDraft = null;
    this.save();
  }

  personName(person: string) { return this.bill.people.find(entry => entry.id === person)?.name ?? ''; }
  unassigned(entry: Item) { return portions(entry).filter(group => !group.length).length; }
  ownedPortions(entry: Item) {
    return entry.portions.filter(group => group.includes(this.active)).length;
  }

  setSinglePortion(entry: Item, included: boolean) {
    const group = entry.portions[0] ?? [];
    entry.portions = [included ? [...new Set([...group, this.active])] : group.filter(person => person !== this.active)];
    this.save();
  }

  changePortionCount(entry: Item, delta: 1 | -1) {
    const groups = portions(entry);
    let index = delta === 1
      ? groups.findIndex(group => group.length === 0)
      : groups.findIndex(group => group.length === 1 && group[0] === this.active);
    if (index === -1 && delta === -1) index = groups.findIndex(group => group.includes(this.active));
    if (index === -1) return;
    groups[index] = delta === 1 ? [this.active] : groups[index].filter(person => person !== this.active);
    entry.portions = groups;
    this.save();
  }

  editShared(entry: Item) {
    this.editing = entry;
    this.shared = portions(entry).map(group => [...group]);
  }

  toggleShare(index: number, person: string) {
    const group = this.shared[index];
    this.shared[index] = group.includes(person) ? group.filter(member => member !== person) : [...group, person];
  }

  shareAmount(entry: Item, group: string[]) {
    return group.length ? Math.round(itemTotal(entry) / entry.quantity / group.length) : 0;
  }

  commitShared() {
    if (this.editing) this.editing.portions = this.shared;
    this.editing = null;
    this.save();
  }

  equalSplit() {
    if (this.remaining !== this.count && !this.equalPrompt) {
      this.equalPrompt = true;
      return;
    }
    for (const entry of this.bill.items) entry.portions = [];
    this.bill.equal = true;
    this.equalPrompt = false;
    this.onlyRemaining = false;
    this.save();
  }

  async copy() {
    if (!this.ready) return;
    const text = [
      this.bill.name.trim() || 'Split Bill',
      'Total ' + money(this.total) + (this.bill.equal ? ' · Dibagi rata' : ''),
      ...this.result.map(person => {
        const details = [
          ...person.items.map(entry => entry.name + ' ' + money(entry.amount)),
          person.rounding ? 'Pembulatan ' + money(person.rounding) : '',
          ...this.fees.map(({ key, label }) => person[key] ? label + ' ' + money(key === 'voucher' ? -person[key] : person[key]) : ''),
        ].filter(Boolean);
        const status = person.id === this.bill.payer ? 'Sudah dibayar' : 'Transfer ke ' + this.personName(this.bill.payer);
        return person.name + ' — ' + money(person.amount) + ' (' + status + ')' +
          (!this.bill.equal && details.length ? '\n  ' + details.join(' · ') : '');
      }),
    ].join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      this.notice.set('Ringkasan disalin.');
    } catch {
      this.copyFallback = text;
      this.notice.set('Pilih dan salin teks ringkasan di bawah.');
    }
  }
}
