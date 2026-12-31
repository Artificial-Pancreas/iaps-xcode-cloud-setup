import { CONFIG } from "./config.js";
import { createFlow } from "./flow.js";
import { HOST_ID, openForm } from "./form.js";

// The shortcut puts the GitHub name here; the bookmark leaves it empty.
const PRESET_OWNER = "%%OWNER%%";

export function start() {
  if (location.hostname !== CONFIG.appleHost) {
    alert(`Open https://${CONFIG.appleHost} in this browser, sign in, and run this again there.`);
    return;
  }
  if (document.getElementById(HOST_ID)) return;

  // Apple's page is reported to replace window.fetch with one that can fail or hang, while another
  // source uses it without trouble. An empty same-origin frame has the browser's own.
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  document.documentElement.append(frame);
  const fetch = (address, options) => frame.contentWindow.fetch(address, options);

  openForm({
    document,
    storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) },
    flow: createFlow({ fetch, uuid: () => crypto.randomUUID() }),
    owner: PRESET_OWNER,
    browser: globalThis.navigator?.userAgent,
    copy: (text) => navigator.clipboard.writeText(text),
    onClose: () => frame.remove()
  });
}
