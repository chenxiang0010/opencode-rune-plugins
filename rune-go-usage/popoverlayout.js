// The quota popover's size. The host ignores `PopoverSpec.width` for a popover that draws its own card (official
// Rune), so the card takes this width itself; without one it is as wide as its longest text.

const M = {};

M.WIDTH = 340;
// The host keeps a popover 8 pt inside the window on both sides.
const MARGIN = 16;
// Under either size the popover draws one line per limit. The full layout with every provider needs about 600 pt of
// window height.
M.DENSE_WIDTH = 960;
M.DENSE_HEIGHT = 640;

function size(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

// `window` is the window's size in points, either side undefined on a host that does not say; `narrow` is
// `Layout.Narrow()`, which then decides alone.
M.choose = function choose(window, narrow) {
  const width = size(window.width);
  const height = size(window.height);
  return {
    width: width === undefined ? M.WIDTH : Math.max(1, Math.min(M.WIDTH, Math.floor(width) - MARGIN)),
    dense: narrow === true || (width !== undefined && width < M.DENSE_WIDTH) || (height !== undefined && height < M.DENSE_HEIGHT),
  };
};

module.exports = M;
