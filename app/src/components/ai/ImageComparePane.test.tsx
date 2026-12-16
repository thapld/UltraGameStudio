import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ImageComparePane from './ImageComparePane';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('ImageComparePane', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('switches across Before/After Slider, Onion-Skin (0%/50%/100% + opacity), and Side-by-Side modes', async () => {
    await act(async () => {
      root.render(
        createElement(ImageComparePane, {
          beforeSrc: 'data:image/png;base64,BEFORE',
          afterSrc: 'data:image/png;base64,AFTER',
          beforeDimensions: { width: 512, height: 512 },
          afterDimensions: { width: 512, height: 512 },
        }),
      );
    });

    // Checkerboard background and exact dimension match badge
    expect(container.querySelector('[data-checkerboard="true"]')).not.toBeNull();
    const dimBadge = container.querySelector('[data-dimension-status="match"]');
    expect(dimBadge?.textContent).toContain('Original 512×512 vs New 512×512');
    expect(container.querySelector('[data-dimension-warning="true"]')).toBeNull();

    // Default mode: slider
    const sliderTab = container.querySelector<HTMLButtonElement>('[role="tab"][data-compare-mode="slider"]');
    expect(sliderTab?.getAttribute('aria-selected')).toBe('true');

    const sliderRange = container.querySelector<HTMLInputElement>('input[type="range"][aria-label="Before/After split"]');
    expect(sliderRange).not.toBeNull();
    await act(async () => {
      setInputValue(sliderRange!, '25');
    });
    const beforeOverlay = container.querySelector<HTMLElement>('[data-compare-layer="before-clip"]');
    expect(beforeOverlay?.style.clipPath).toBe('inset(0 75% 0 0)');

    // Switch to Onion-Skin
    const onionTab = container.querySelector<HTMLButtonElement>('[role="tab"][data-compare-mode="onion"]');
    await act(async () => {
      onionTab?.click();
    });
    expect(onionTab?.getAttribute('aria-selected')).toBe('true');

    const afterOnion = container.querySelector<HTMLImageElement>('[data-compare-layer="onion-after"]');
    expect(afterOnion).not.toBeNull();
    expect(afterOnion?.style.opacity).toBe('0.5');

    // Quick preset buttons: 0%, 50%, 100%
    const preset0 = container.querySelector<HTMLButtonElement>('[data-onion-preset="0"]');
    const preset100 = container.querySelector<HTMLButtonElement>('[data-onion-preset="100"]');
    await act(async () => {
      preset0?.click();
    });
    expect(afterOnion?.style.opacity).toBe('0');

    await act(async () => {
      preset100?.click();
    });
    expect(afterOnion?.style.opacity).toBe('1');

    // Opacity slider
    const opacityRange = container.querySelector<HTMLInputElement>('input[type="range"][aria-label="Onion-Skin opacity"]');
    await act(async () => {
      setInputValue(opacityRange!, '35');
    });
    expect(afterOnion?.style.opacity).toBe('0.35');

    // Switch to Side-by-Side
    const sideTab = container.querySelector<HTMLButtonElement>('[role="tab"][data-compare-mode="side-by-side"]');
    await act(async () => {
      sideTab?.click();
    });
    expect(sideTab?.getAttribute('aria-selected')).toBe('true');
    const sidePanes = container.querySelectorAll('[data-compare-side]');
    expect(sidePanes).toHaveLength(2);
  });

  it('shows pixel-grid at >= 400% zoom and synchronizes zoom/pan in Side-by-Side mode', async () => {
    await act(async () => {
      root.render(
        createElement(ImageComparePane, {
          beforeSrc: 'data:image/png;base64,BEFORE',
          afterSrc: 'data:image/png;base64,AFTER',
          initialMode: 'onion',
        }),
      );
    });

    // At 100%, pixel grid is inactive
    expect(container.querySelector('[data-pixel-grid="true"]')).toBeNull();

    // Click 400% zoom button
    const zoom400Btn = container.querySelector<HTMLButtonElement>('[data-zoom-preset="400"]');
    await act(async () => {
      zoom400Btn?.click();
    });
    expect(container.querySelector('output[aria-label="Zoom level"]')?.textContent).toBe('400%');
    expect(container.querySelector('[data-pixel-grid="true"]')).not.toBeNull();

    // Switch to Side-by-Side and pan one pane -> both images transform identically
    const sideTab = container.querySelector<HTMLButtonElement>('[role="tab"][data-compare-mode="side-by-side"]');
    await act(async () => {
      sideTab?.click();
    });

    const panes = container.querySelectorAll<HTMLDivElement>('.ai-image-compare-viewport');
    expect(panes).toHaveLength(2);
    for (const pane of panes) {
      pane.setPointerCapture = vi.fn();
      pane.hasPointerCapture = vi.fn(() => true);
      pane.releasePointerCapture = vi.fn();
    }

    const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, clientY: 100 });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    const move = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 130, clientY: 85 });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    const up = new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 130, clientY: 85 });
    Object.defineProperty(up, 'pointerId', { value: 1 });

    await act(async () => {
      panes[0].dispatchEvent(down);
      panes[0].dispatchEvent(move);
      panes[0].dispatchEvent(up);
    });

    const imgs = container.querySelectorAll<HTMLImageElement>('[data-compare-side] img');
    expect(imgs).toHaveLength(2);
    expect(imgs[0].style.transform).toBe('translate(30px, -15px) scale(4)');
    expect(imgs[1].style.transform).toBe('translate(30px, -15px) scale(4)');
  });

  it('displays pixel mismatch warning when original and reskinned dimensions differ', async () => {
    await act(async () => {
      root.render(
        createElement(ImageComparePane, {
          beforeSrc: 'data:image/png;base64,BEFORE',
          afterSrc: 'data:image/png;base64,AFTER',
          beforeDimensions: { width: 512, height: 512 },
          afterDimensions: { width: 500, height: 512 },
        }),
      );
    });

    const badge = container.querySelector('[data-dimension-status="mismatch"]');
    expect(badge?.textContent).toContain('Original 512×512 vs New 500×512');
    const warning = container.querySelector('[data-dimension-warning="true"]');
    expect(warning?.textContent).toContain('Pixel dimension mismatch warning');
    expect(warning?.textContent).toContain('-12×+0 px');
  });
});
