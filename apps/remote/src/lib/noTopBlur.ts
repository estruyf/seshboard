/**
 * `<no-ios-top-blur>`: removes the blur iOS 27 draws over the top of Home Screen web apps.
 *
 * iOS leaves that blur out while the page has a `::backdrop`, so the element opens itself as an invisible, inert,
 * manual popover as soon as it is on the page. It is the second line only: the first is each screen's solid top bar, which
 * WebKit's own rules ask for (styles.css, `header.safe-top`). The idea is from knowler/fuck-you-too-apple-element.
 */
export class NoIosTopBlurElement extends HTMLElement {
  connectedCallback(): void {
    // Browsers without popovers (iOS before 17) have no blur to remove either.
    if (typeof this.showPopover !== 'function') return;
    this.popover = 'manual';
    this.inert = true;
    this.setAttribute('aria-hidden', 'true');
    this.style.opacity = '0';
    this.style.pointerEvents = 'none';
    if (!this.matches(':popover-open')) this.showPopover();
  }

  disconnectedCallback(): void {
    if (typeof this.hidePopover === 'function' && this.matches(':popover-open')) this.hidePopover();
  }
}

if (!customElements.get('no-ios-top-blur')) customElements.define('no-ios-top-blur', NoIosTopBlurElement);
