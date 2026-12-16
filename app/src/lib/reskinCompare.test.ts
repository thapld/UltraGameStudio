import { describe, expect, it } from 'vitest';
import {
  buildCompareMetaPatch,
  clampCompareZoom,
  clampOnionOpacity,
  clampSliderPosition,
  compareDimensions,
  extractCompareMetadataFromMeta,
  shouldShowPixelGrid,
  zoomPercentage,
} from './reskinCompare';

describe('reskinCompare', () => {
  it('clamps slider, onion opacity, and zoom within safe bounds', () => {
    expect(clampSliderPosition(-12)).toBe(0);
    expect(clampSliderPosition(42.5)).toBe(42.5);
    expect(clampSliderPosition(180)).toBe(100);
    expect(clampSliderPosition(Number.NaN)).toBe(50);

    expect(clampOnionOpacity(-1)).toBe(0);
    expect(clampOnionOpacity(50)).toBe(50);
    expect(clampOnionOpacity(200)).toBe(100);
    expect(clampOnionOpacity(Number.POSITIVE_INFINITY)).toBe(50);

    expect(clampCompareZoom(0.01)).toBe(0.1);
    expect(clampCompareZoom(4)).toBe(4);
    expect(clampCompareZoom(99)).toBe(16);
    expect(clampCompareZoom(Number.NaN)).toBe(1);
    expect(zoomPercentage(4)).toBe(400);
  });

  it('activates pixel grid only at or above 400% zoom', () => {
    expect(shouldShowPixelGrid(1)).toBe(false);
    expect(shouldShowPixelGrid(3.99)).toBe(false);
    expect(shouldShowPixelGrid(4)).toBe(true);
    expect(shouldShowPixelGrid(8)).toBe(true);
    expect(shouldShowPixelGrid(Number.NaN)).toBe(false);
  });

  it('compares dimensions and flags exact pixel and aspect-ratio mismatches', () => {
    const exact = compareDimensions({ width: 512, height: 512 }, { width: 512, height: 512 });
    expect(exact.status).toBe('match');
    expect(exact.exactPixelMatch).toBe(true);
    expect(exact.aspectRatioMismatch).toBe(false);
    expect(exact.pixelDelta).toEqual({ width: 0, height: 0 });
    expect(exact.badgeText).toBe('Original 512×512 vs New 512×512');
    expect(exact.warningText).toBeNull();

    const sameRatioDifferentSize = compareDimensions(
      { width: 512, height: 512 },
      { width: 1024, height: 1024 },
    );
    expect(sameRatioDifferentSize.status).toBe('mismatch');
    expect(sameRatioDifferentSize.exactPixelMatch).toBe(false);
    expect(sameRatioDifferentSize.aspectRatioMismatch).toBe(false);
    expect(sameRatioDifferentSize.pixelDelta).toEqual({ width: 512, height: 512 });
    expect(sameRatioDifferentSize.badgeText).toBe('Original 512×512 vs New 1024×1024');
    expect(sameRatioDifferentSize.warningText).toContain('+512×+512 px');
    expect(sameRatioDifferentSize.warningText).not.toContain('aspect ratio mismatch');

    const ratioDrift = compareDimensions(
      { width: 1200, height: 630 },
      { width: 1024, height: 1024 },
    );
    expect(ratioDrift.status).toBe('mismatch');
    expect(ratioDrift.aspectRatioMismatch).toBe(true);
    expect(ratioDrift.pixelDelta).toEqual({ width: -176, height: 394 });
    expect(ratioDrift.warningText).toContain('-176×+394 px');
    expect(ratioDrift.warningText).toContain('aspect ratio mismatch');

    const partial = compareDimensions({ width: 800, height: 600 }, null);
    expect(partial.status).toBe('unknown');
    expect(partial.badgeText).toBe('Original 800×600 vs New ?×?');
    expect(partial.warningText).toBeNull();

    const unknown = compareDimensions(null, null);
    expect(unknown.status).toBe('unknown');
    expect(unknown.badgeText).toBe('Unknown dimensions (Original ?×? vs New ?×?)');
    expect(unknown.warningText).toBeNull();
  });

  it('extracts compareBeforePath and dimensions from AssetEntry.meta variants', () => {
    expect(
      extractCompareMetadataFromMeta({
        compareBeforePath: 'E:/reskin/orig/icon.png',
        originalWidth: 512,
        originalHeight: 512,
        reskinWidth: 512,
        reskinHeight: 512,
      }),
    ).toEqual({
      compareBeforePath: 'E:/reskin/orig/icon.png',
      compareBeforeUrl: null,
      compareBeforeLabel: 'icon.png',
      originalDimensions: { width: 512, height: 512 },
      afterDimensions: { width: 512, height: 512 },
    });

    expect(
      extractCompareMetadataFromMeta({
        originalPath: '  /tmp/atlas-before.png  ',
        compareBeforeUrl: 'data:image/png;base64,AAAA',
        actualW: 1024,
        actualH: 512,
        afterSize: { width: 1024, height: 512 },
      }),
    ).toEqual({
      compareBeforePath: '/tmp/atlas-before.png',
      compareBeforeUrl: 'data:image/png;base64,AAAA',
      compareBeforeLabel: 'atlas-before.png',
      originalDimensions: { width: 1024, height: 512 },
      afterDimensions: { width: 1024, height: 512 },
    });

    const patch = buildCompareMetaPatch({
      compareBeforePath: 'E:/orig/hero.png',
      originalDimensions: { width: 256, height: 256 },
      afterDimensions: { width: 256, height: 256 },
    });
    expect(patch).toEqual({
      compareBeforePath: 'E:/orig/hero.png',
      originalWidth: 256,
      originalHeight: 256,
      reskinWidth: 256,
      reskinHeight: 256,
    });
  });
});
