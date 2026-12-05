import '@testing-library/jest-dom/vitest';

// jsdom does not implement CSS.supports; stub it so NavBar's useEffect can run
if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
  Object.defineProperty(globalThis, 'CSS', {
    value: { supports: () => false },
    writable: true,
  });
}

// jsdom does not implement window.matchMedia; provide a safe default stub
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// jsdom 31 applies `[popover]:not(:popover-open) { display: none; }` in its UA stylesheet
// without implementing the Popover API (`showPopover`, `hidePopover`, `popovertarget`, `:popover-open`).
if (
  typeof HTMLElement !== 'undefined' &&
  typeof HTMLElement.prototype.showPopover !== 'function'
) {
  const openPopovers = new WeakSet<HTMLElement>();
  const openAutoPopovers = new Set<HTMLElement>();

  if (typeof globalThis.ToggleEvent === 'undefined') {
    class ToggleEventPolyfill extends Event {
      readonly oldState: string;
      readonly newState: string;
      constructor(type: string, init: ToggleEventInit = {}) {
        super(type, init);
        this.oldState = init.oldState ?? '';
        this.newState = init.newState ?? '';
      }
    }
    Object.defineProperty(globalThis, 'ToggleEvent', {
      value: ToggleEventPolyfill,
      writable: true,
      configurable: true,
    });
  }

  const getPopoverType = (el: HTMLElement): 'auto' | 'manual' | null => {
    if (!el.hasAttribute('popover')) return null;
    const raw = el.getAttribute('popover')?.toLowerCase() ?? '';
    return raw === '' || raw === 'auto' ? 'auto' : 'manual';
  };

  const dispatchToggle = (
    el: HTMLElement,
    type: 'beforetoggle' | 'toggle',
    oldState: 'open' | 'closed',
    newState: 'open' | 'closed',
    cancelable = false,
  ): boolean => {
    const event = new globalThis.ToggleEvent(type, {
      oldState,
      newState,
      cancelable,
    });
    return el.dispatchEvent(event);
  };

  HTMLElement.prototype.showPopover = function showPopover() {
    const popoverType = getPopoverType(this);
    if (!popoverType) {
      throw new DOMException(
        'Not supported on elements that do not have a popover attribute.',
        'NotSupportedError',
      );
    }
    if (!this.isConnected) {
      throw new DOMException('Cannot show a disconnected popover.', 'InvalidStateError');
    }
    if (openPopovers.has(this)) return;

    if (popoverType === 'auto') {
      for (const other of [...openAutoPopovers]) {
        if (!other.isConnected) {
          openAutoPopovers.delete(other);
          openPopovers.delete(other);
        } else if (!other.contains(this)) {
          other.hidePopover();
        }
      }
    }

    if (!dispatchToggle(this, 'beforetoggle', 'closed', 'open', true)) return;

    openPopovers.add(this);
    if (popoverType === 'auto') openAutoPopovers.add(this);
    dispatchToggle(this, 'toggle', 'closed', 'open');
  };

  HTMLElement.prototype.hidePopover = function hidePopover() {
    const popoverType = getPopoverType(this);
    if (!popoverType) {
      throw new DOMException(
        'Not supported on elements that do not have a popover attribute.',
        'NotSupportedError',
      );
    }
    if (!openPopovers.has(this)) return;

    dispatchToggle(this, 'beforetoggle', 'open', 'closed');
    openPopovers.delete(this);
    openAutoPopovers.delete(this);
    dispatchToggle(this, 'toggle', 'open', 'closed');
  };

  HTMLElement.prototype.togglePopover = function togglePopover(
    options?: boolean | { force?: boolean },
  ): boolean {
    const force = typeof options === 'boolean' ? options : options?.force;
    const shouldOpen = force ?? !openPopovers.has(this);
    if (shouldOpen) {
      this.showPopover();
    } else {
      this.hidePopover();
    }
    return openPopovers.has(this);
  };

  if (!('popover' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'popover', {
      configurable: true,
      get(this: HTMLElement) {
        return getPopoverType(this);
      },
      set(this: HTMLElement, value: string | null) {
        if (value === null) {
          this.removeAttribute('popover');
        } else {
          this.setAttribute('popover', value);
        }
      },
    });
  }

  const originalMatches = Element.prototype.matches;
  Element.prototype.matches = function matches(
    this: Element,
    selector: string,
  ): boolean {
    if (selector.trim() === ':popover-open') {
      return this instanceof HTMLElement && openPopovers.has(this);
    }
    return originalMatches.call(this, selector);
  } as typeof Element.prototype.matches;

  const originalGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = (elt: Element, pseudoElt?: string | null) => {
    const style = originalGetComputedStyle(elt, pseudoElt);
    if (
      !pseudoElt &&
      elt instanceof HTMLElement &&
      openPopovers.has(elt) &&
      elt.style.display === '' &&
      style.display === 'none'
    ) {
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'display') return 'block';
          if (prop === 'getPropertyValue') {
            return (name: string) =>
              name === 'display' ? 'block' : target.getPropertyValue(name);
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    }
    return style;
  };

  const resolvePopoverTarget = (trigger: Element): HTMLElement | null => {
    const targetId = trigger.getAttribute('popovertarget');
    if (!targetId) return null;
    const target = trigger.ownerDocument.getElementById(targetId);
    return target instanceof HTMLElement && getPopoverType(target) !== null ? target : null;
  };

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const targetNode = event.target instanceof Element ? event.target : null;
    const trigger = targetNode?.closest?.('[popovertarget]') ?? null;
    if (trigger && !(trigger as HTMLButtonElement).disabled) {
      const popover = resolvePopoverTarget(trigger);
      if (popover) {
        const action = trigger.getAttribute('popovertargetaction')?.toLowerCase() ?? 'toggle';
        if (action === 'show') {
          popover.showPopover();
        } else if (action === 'hide') {
          popover.hidePopover();
        } else {
          popover.togglePopover();
        }
        return;
      }
    }

    if (event.target instanceof Node) {
      for (const popover of [...openAutoPopovers]) {
        if (!popover.isConnected) {
          openAutoPopovers.delete(popover);
          openPopovers.delete(popover);
        } else if (!popover.contains(event.target)) {
          popover.hidePopover();
        }
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    for (const popover of [...openAutoPopovers]) {
      if (!popover.isConnected) {
        openAutoPopovers.delete(popover);
        openPopovers.delete(popover);
      } else {
        popover.hidePopover();
      }
    }
  });
}
