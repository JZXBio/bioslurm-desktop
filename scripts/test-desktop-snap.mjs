import assert from 'node:assert/strict';
import {
    detectSnapTarget,
    SNAP_EDGE_THRESHOLD,
    SNAP_TARGET,
} from '../src/components/MiddlePanel/desktopSnap.js';

// Remote server page: x 100..1300, y 100..900, with a 48px taskbar at the bottom.
const page = { left: 100, top: 100, right: 1300, bottom: 900 };
const TASK_BAR = 48;
const pBottom = page.bottom - TASK_BAR;
const snap = (x, y) => detectSnapTarget(x, y, page, TASK_BAR);

// 2cm at CSS 96dpi ≈ 75.6px.
assert.ok(Math.abs(SNAP_EDGE_THRESHOLD - 75.59055118110236) < 1e-9);

// Window near the left edge is irrelevant: only the pointer position matters.
// Pointer at (362, 416) is far from every page border -> no snap, even when a
// window itself sits only 10px from the page's left edge.
assert.equal(snap(362, 416), SNAP_TARGET.NONE);
assert.equal(snap(700, 500), SNAP_TARGET.NONE);

// Pointer within 2cm of each border.
assert.equal(snap(160, 416), SNAP_TARGET.LEFT);       // 60px from left
assert.equal(snap(1250, 500), SNAP_TARGET.RIGHT);    // 50px from right
assert.equal(snap(700, 150), SNAP_TARGET.MAXIMIZE);  // 50px below page top
assert.equal(snap(700, pBottom - 50), SNAP_TARGET.BOTTOM);
assert.equal(snap(700, 900), SNAP_TARGET.BOTTOM);    // pointer over the taskbar

// Exact 2cm boundary triggers; just beyond it does not.
assert.equal(snap(page.left + SNAP_EDGE_THRESHOLD, 500), SNAP_TARGET.LEFT);
assert.equal(snap(page.left + SNAP_EDGE_THRESHOLD + 1, 500), SNAP_TARGET.NONE);
assert.equal(snap(page.right - SNAP_EDGE_THRESHOLD, 500), SNAP_TARGET.RIGHT);
assert.equal(snap(page.right - SNAP_EDGE_THRESHOLD - 1, 500), SNAP_TARGET.NONE);

// Pointer just outside a border but still within 2cm still snaps.
assert.equal(snap(page.left - 50, 500), SNAP_TARGET.LEFT);
assert.equal(snap(700, page.top - 50), SNAP_TARGET.MAXIMIZE);
assert.equal(snap(page.right + 50, 500), SNAP_TARGET.RIGHT);

// Pointer farther than 2cm outside the page does not snap.
assert.equal(snap(page.left - SNAP_EDGE_THRESHOLD - 1, 500), SNAP_TARGET.NONE);
assert.equal(snap(700, page.top - SNAP_EDGE_THRESHOLD - 1), SNAP_TARGET.NONE);
assert.equal(snap(page.right + SNAP_EDGE_THRESHOLD + 1, 500), SNAP_TARGET.NONE);
assert.equal(snap(700, pBottom + SNAP_EDGE_THRESHOLD + 1), SNAP_TARGET.NONE);

// Corners combine the two nearby borders.
assert.equal(snap(150, 150), SNAP_TARGET.TOP_LEFT);
assert.equal(snap(1250, 150), SNAP_TARGET.TOP_RIGHT);
assert.equal(snap(150, pBottom - 30), SNAP_TARGET.BOTTOM_LEFT);
assert.equal(snap(1250, pBottom - 30), SNAP_TARGET.BOTTOM_RIGHT);

// A tiny page where both opposite borders are inside the 2cm range: choose by
// the half the pointer is in, never both at once.
const tiny = { left: 0, top: 0, right: 100, bottom: 400 };
const tinySnap = (x, y) => detectSnapTarget(x, y, tiny, TASK_BAR);
assert.equal(tinySnap(30, 200), SNAP_TARGET.LEFT);
assert.equal(tinySnap(70, 200), SNAP_TARGET.RIGHT);

console.log('All desktop snap target tests passed.');
