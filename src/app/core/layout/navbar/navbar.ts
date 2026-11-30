import { RouterLink, RouterLinkActive } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';

@Component({
  selector: 'app-navbar',
  imports: [CommonModule, RouterLink, RouterLinkActive],
  templateUrl: './navbar.html',
  styleUrl: './navbar.css',
  host: { '(document:click)': 'closeToolsOnOutsideClick($event)' },
})
export class Navbar {
  readonly tools = [{ label: 'Split Bill', route: '/tools/split-bill' }];
  isMobileMenuOpen = false;
  isToolsMenuOpen = false;

  toggleMobileMenu() {
    this.isMobileMenuOpen = !this.isMobileMenuOpen;
    this.isToolsMenuOpen = false;
  }

  closeMenus() {
    this.isMobileMenuOpen = false;
    this.isToolsMenuOpen = false;
  }

  closeToolsOnOutsideClick(event: MouseEvent) {
    if (this.isToolsMenuOpen && event.target instanceof Element && !event.target.closest('.tools-dropdown')) {
      this.isToolsMenuOpen = false;
    }
  }

  closeToolsOnFocusOut(event: FocusEvent, dropdown: HTMLElement) {
    if (event.relatedTarget instanceof Node && !dropdown.contains(event.relatedTarget)) {
      this.isToolsMenuOpen = false;
    }
  }

  closeToolsOnEscape(event: Event, trigger: HTMLButtonElement) {
    if (!this.isToolsMenuOpen) return;
    event.stopPropagation();
    this.isToolsMenuOpen = false;
    trigger.focus();
  }
}
