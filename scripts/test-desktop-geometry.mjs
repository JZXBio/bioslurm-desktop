import assert from 'node:assert/strict';
import { SNAP_TARGET } from '../src/components/MiddlePanel/desktopSnap.js';
import {
    alignWindowPosition,
    alignWindowRect,
    getDevicePixelRatio,
    getSnapWindowRect,
    snapToDevicePx,
} from '../src/components/MiddlePanel/desktopGeometry.js';

const TASK_BAR = 48;
const DEFAULTS = { taskBarHeight: TASK_BAR, defaultWidth: 800, defaultHeight: 500 };
const opts = (dpr) => ({ ...DEFAULTS, dpr });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const isInteger = (v) => near(v, Math.round(v));
const isDeviceAligned = (v, dpr) => isInteger(v * dpr);

// In Node there is no window: fall back to 1.
assert.equal(getDevicePixelRatio(), 1);

// 1) DPR=1, odd page size: every snapped rect must use whole CSS pixels.
{
    const page = { left: 49, top: 41, width: 1871, height: 999 };
    const rect = (target) => getSnapWindowRect(target, page, opts(1));

    assert.deepEqual(rect(SNAP_TARGET.LEFT), { x: 0, y: 0, width: 935, height: 951 });
    assert.deepEqual(rect(SNAP_TARGET.RIGHT), { x: 935, y: 0, width: 936, height: 951 });
    assert.deepEqual(rect(SNAP_TARGET.TOP_LEFT), { x: 0, y: 0, width: 935, height: 475 });
    assert.deepEqual(rect(SNAP_TARGET.TOP_RIGHT), { x: 935, y: 0, width: 936, height: 475 });
    assert.deepEqual(rect(SNAP_TARGET.BOTTOM_LEFT), { x: 0, y: 475, width: 935, height: 476 });
    assert.deepEqual(rect(SNAP_TARGET.BOTTOM_RIGHT), { x: 935, y: 475, width: 936, height: 476 });
    assert.deepEqual(rect(SNAP_TARGET.BOTTOM), { x: 536, y: 431, width: 800, height: 500 });
    assert.deepEqual(rect(SNAP_TARGET.MAXIMIZE), { x: 0, y: 0, width: 1871, height: 951 });

    for (const target of [
        SNAP_TARGET.LEFT, SNAP_TARGET.RIGHT, SNAP_TARGET.TOP_LEFT, SNAP_TARGET.TOP_RIGHT,
        SNAP_TARGET.BOTTOM_LEFT, SNAP_TARGET.BOTTOM_RIGHT, SNAP_TARGET.BOTTOM, SNAP_TARGET.MAXIMIZE,
    ]) {
        const r = rect(target);
        assert.ok([r.x, r.y, r.width, r.height].every(isInteger), `${target} must use integer px`);
    }

    // Left/right halves and top/bottom quarters stay exact complements.
    const left = rect(SNAP_TARGET.LEFT);
    const right = rect(SNAP_TARGET.RIGHT);
    assert.equal(left.width + right.width, 1871);
    assert.equal(left.x + left.width, right.x);
    const top = rect(SNAP_TARGET.TOP_LEFT);
    const bottom = rect(SNAP_TARGET.BOTTOM_LEFT);
    assert.equal(top.height + bottom.height, 951);
    assert.equal(top.y + top.height, bottom.y);
}

// 2) Fractional page geometry + non-integer DPR: all edges land on device pixels.
{
    const dpr = 1.25;
    const page = { left: 48.4, top: 40.6, width: 1871.2, height: 999.1 };
    const usableLeft = snapToDevicePx(page.left, dpr);
    const usableRight = snapToDevicePx(page.left + page.width, dpr);
    const usableTop = snapToDevicePx(page.top, dpr);
    const usableBottom = snapToDevicePx(page.top + page.height - TASK_BAR, dpr);
    const targets = [
        SNAP_TARGET.LEFT, SNAP_TARGET.RIGHT, SNAP_TARGET.TOP_LEFT, SNAP_TARGET.TOP_RIGHT,
        SNAP_TARGET.BOTTOM_LEFT, SNAP_TARGET.BOTTOM_RIGHT, SNAP_TARGET.BOTTOM, SNAP_TARGET.MAXIMIZE,
    ];
    for (const target of targets) {
        const r = getSnapWindowRect(target, page, opts(dpr));
        assert.ok(r, `${target} should return a rect`);
        const absLeft = page.left + r.x;
        const absTop = page.top + r.y;
        const absRight = absLeft + r.width;
        const absBottom = absTop + r.height;
        for (const [name, value] of [['left', absLeft], ['top', absTop], ['right', absRight], ['bottom', absBottom]]) {
            assert.ok(isDeviceAligned(value, dpr), `${target} ${name} must align to device pixels`);
        }
        assert.ok(r.width > 0 && r.height > 0);
        // Edges may round at most one device pixel beyond the original page bounds.
        const tol = 1 / dpr + 1e-6;
        assert.ok(absLeft >= page.left - tol && absRight <= page.left + page.width + tol, `${target} horizontal bounds`);
        assert.ok(absTop >= page.top - tol && absBottom <= page.top + page.height - TASK_BAR + tol, `${target} vertical bounds`);
    }

    // Bottom small window is centered on device pixels and sits 20px above the taskbar.
    const bottom = getSnapWindowRect(SNAP_TARGET.BOTTOM, page, opts(dpr));
    const bottomLeft = page.left + bottom.x;
    const bottomRight = bottomLeft + bottom.width;
    const centerError = Math.abs((bottomLeft + bottomRight) / 2 - (usableLeft + usableRight) / 2);
    assert.ok(centerError <= 1 / dpr + 1e-6, 'bottom window should be centered');
    assert.ok(near(page.top + bottom.y + bottom.height, usableBottom - 20, 1 / dpr + 1e-6));
}

// 3) Dragging: align relative positions to the device pixel grid.
{
    assert.deepEqual(
        alignWindowPosition(12.3, 300.7, { left: 0, top: 0 }, 1),
        { x: 12, y: 301 },
    );
    const page = { left: 48.4, top: 40.6 };
    const aligned = alignWindowPosition(12.3, 300.7, page, 1.25);
    assert.ok(isDeviceAligned(page.left + aligned.x, 1.25));
    assert.ok(isDeviceAligned(page.top + aligned.y, 1.25));
    assert.ok(near(page.left + aligned.x, 60.8, 1e-6));
    assert.ok(near(page.top + aligned.y, 341.6, 1e-6));
}

// 4) Resizing: align position and size together, so both edges are crisp.
{
    const page = { left: 0, top: 0 };
    assert.deepEqual(
        alignWindowRect({ x: 10.4, y: 20.6, width: 500.5, height: 300.2 }, page, 1),
        { x: 10, y: 21, width: 501, height: 300 },
    );
    const fractionalPage = { left: 48.4, top: 40.6 };
    const r = alignWindowRect({ x: 12.3, y: 300.7, width: 500.5, height: 300.2 }, fractionalPage, 1.25);
    for (const value of [
        fractionalPage.left + r.x,
        fractionalPage.top + r.y,
        fractionalPage.left + r.x + r.width,
        fractionalPage.top + r.y + r.height,
    ]) {
        assert.ok(isDeviceAligned(value, 1.25));
    }
    assert.ok(r.width > 0 && r.height > 0);
}

// 5) Unknown targets are ignored.
assert.equal(getSnapWindowRect(SNAP_TARGET.NONE, { left: 0, top: 0, width: 1000, height: 800 }, opts(1)), null);
assert.equal(getSnapWindowRect('nope', { left: 0, top: 0, width: 1000, height: 800 }, opts(1)), null);

console.log('All desktop window geometry tests passed.');
