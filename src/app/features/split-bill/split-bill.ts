import { Component, Directive, ElementRef, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { breakdown, item, itemTotal, money, newBill, portions, subtotal, total, type Bill, type Item, id } from './bill';
import { scanReceipt } from './receipt';

const DRAFT = 'tools.split-bill.v1';

@Directive({ selector: 'dialog[splitModal]' })
class SplitModal {
  private readonly dialog = inject(ElementRef<HTMLDialogElement>);
  ngAfterViewInit() { this.dialog.nativeElement.showModal(); }
}

@Component({
  imports: [FormsModule, SplitModal],
  templateUrl: './split-bill.html',
  styleUrl: './split-bill.css',
})
export class SplitBill {
  readonly money = money;
  readonly itemTotal = itemTotal;
  readonly portions = portions;
  readonly fees = [
    { key: 'tax', label: 'Pajak' }, { key: 'service', label: 'Servis' },
    { key: 'voucher', label: 'Voucher struk' }, { key: 'other', label: 'Lainnya' },
  ] as const;
  readonly stepNames = ['Periksa struk', 'Pilih peserta', 'Bagi pesanan', 'Ringkasan'];
  bill = newBill();
  step = 0;
  active = '';
  name = '';
  photo = '';
  photoExpanded = false;
  scanning = signal(false);
  notice = signal('');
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
        const draft = JSON.parse(saved) as { bill: Bill; step: number };
        this.bill = draft.bill;
        this.step = draft.step;
      }
    } catch {
      this.bill = newBill();
      this.step = 0;
    }
    this.active = this.bill.payer;
    effect(() => {
      this.revision();
      try {
        localStorage.setItem(DRAFT, JSON.stringify({ bill: this.bill, step: this.step }));
      } catch {
        this.notice.set('Draf tidak bisa disimpan di perangkat ini.');
      }
    });
  }

  get subtotal() { return subtotal(this.bill); }
  get total() { return total(this.bill); }
  get count() { return this.bill.items.reduce((sum, entry) => sum + entry.quantity, 0); }
  get remaining() { return this.bill.items.reduce((sum, entry) => sum + this.unassigned(entry), 0); }
  get result() { return breakdown(this.bill); }
  get balanced() { return this.bill.expected === null || this.bill.expected === this.total; }
  get valid() {
    return this.bill.items.length > 0 && this.bill.items.every(entry =>
      entry.name.trim() && Number.isInteger(entry.quantity) && entry.quantity >= 1 &&
      itemTotal(entry) >= 0) && this.bill.voucher <= this.subtotal && this.total >= 0;
  }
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

  quantity(entry: Item, value: number | null) {
    entry.quantity = this.number(value, 1, 999);
    entry.portions = entry.portions.slice(0, entry.quantity);
    this.save();
  }

  addItem() {
    this.bill.items.push(item());
    this.save();
  }

  removeItem(entry: Item) {
    this.bill.items = this.bill.items.filter(line => line !== entry);
    this.save();
  }

  async scan(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.scanning()) return;
    this.releasePhoto();
    this.photo = URL.createObjectURL(file);
    this.scanning.set(true);
    this.notice.set('Sedang membaca struk…');
    try {
      const receipt = await scanReceipt(file);
      if (!receipt.items.length) {
        this.notice.set('Menu belum terbaca. Foto ulang atau isi rincian secara manual.');
        return;
      }
      Object.assign(this.bill, receipt, { equal: false });
      this.notice.set('Periksa nama menu, harga, dan biaya sebelum melanjutkan.');
      this.save();
    } catch {
      this.notice.set('Struk gagal dibaca. Foto ulang atau isi rincian secara manual.');
    } finally {
      this.scanning.set(false);
    }
  }

  private releasePhoto() {
    if (this.photo) URL.revokeObjectURL(this.photo);
    this.photo = '';
    this.photoExpanded = false;
  }

  ngOnDestroy() { this.releasePhoto(); }

  go(step: number) {
    if (this.scanning()) return;
    if (step === 1 && this.step === 0) {
      if (!this.valid || !this.balanced) return;
      this.releasePhoto();
    }
    if (step === 2 && this.bill.people.length < 2) return;
    this.step = step;
    this.notice.set('');
    this.save();
    document.getElementById('split-title')?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  reset() {
    this.bill = newBill();
    this.active = this.bill.payer;
    this.name = '';
    this.resetPrompt = false;
    this.onlyRemaining = false;
    this.releasePhoto();
    this.go(0);
  }

  addPerson() {
    const name = this.name.trim();
    if (!name) return;
    this.bill.people.push({ id: id(), name });
    this.name = '';
    this.save();
  }

  removePerson(person: string) {
    if (person === this.bill.payer) return;
    this.bill.people = this.bill.people.filter(entry => entry.id !== person);
    for (const entry of this.bill.items) entry.portions = entry.portions.map(group => group.filter(member => member !== person));
    if (this.active === person) this.active = this.bill.payer;
    this.save();
  }

  personName(person: string) { return this.bill.people.find(entry => entry.id === person)?.name ?? ''; }
  unassigned(entry: Item) { return portions(entry).filter(group => !group.length).length; }
  solo(entry: Item) { return entry.portions.filter(group => group.length === 1 && group[0] === this.active).length; }
  owners(entry: Item) { return [...new Set(entry.portions.flat())]; }

  assign(entry: Item, quantity: number) {
    const groups = portions(entry).map(group => group.length === 1 && group[0] === this.active ? [] : group);
    let left = quantity;
    entry.portions = groups.map(group => group.length || left-- <= 0 ? group : [this.active]);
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
