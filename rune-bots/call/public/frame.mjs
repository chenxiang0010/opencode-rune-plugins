// Optional phone frame around the call page: ?frame=<id> wraps #phone in a Devices.css device (MIT, vendored subset in
// devices/). The Rune call window passes it; every other way of opening the page has no frame. The device keeps its
// real size and is zoomed down to fit the viewport.
const FRAMES = {
  "iphone-14-pro": { width: 428, height: 868 },
  "google-pixel-6-pro": { width: 404, height: 862 },
  "galaxy-s8": { width: 380, height: 828 },
  "iphone-8": { width: 419, height: 871 },
};
const MARGIN = 12;

export function frameFromUrl(search) {
  const id = new URLSearchParams(search).get("frame");
  return id != null && Object.hasOwn(FRAMES, id) ? id : null;
}

function apply(id) {
  const phone = document.getElementById("phone");
  if (phone == null) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "devices/devices.css";
  document.head.appendChild(link);

  const device = document.createElement("div");
  device.className = "device device-" + id;
  const frame = document.createElement("div");
  frame.className = "device-frame";
  phone.parentNode.insertBefore(device, phone);
  frame.appendChild(phone);
  device.appendChild(frame);
  for (const part of ["stripe", "header", "sensors", "btns", "power", "home"]) {
    const el = document.createElement("div");
    el.className = "device-" + part;
    el.setAttribute("aria-hidden", "true");
    device.appendChild(el);
  }
  phone.classList.add("device-screen");
  document.body.classList.add("framed", "frame-" + id);

  const size = FRAMES[id];
  const fit = () => {
    const scale = Math.min(1, (innerWidth - MARGIN * 2) / size.width, (innerHeight - MARGIN * 2) / size.height);
    device.style.zoom = String(Math.max(0.3, scale));
  };
  fit();
  addEventListener("resize", fit);
}

if (typeof location !== "undefined" && typeof document !== "undefined") {
  const id = frameFromUrl(location.search);
  if (id != null) apply(id);
}
