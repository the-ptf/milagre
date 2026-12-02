/**
 * A frame's downloads and links, the toast that reports them, and handing the pointer to an interactive design.
 *
 * Like `viewer.mjs`, the browser runs these functions from their source, so they use only browser globals.
 */

export function mvActions(view) {
  const toast = document.createElement("div");
  toast.id = "mv-toast";
  toast.setAttribute("role", "status");
  document.body.append(toast);
  let hide = 0;
  view.toast = (text, long = false) => {
    toast.textContent = text;
    toast.classList.add("shown");
    clearTimeout(hide);
    hide = setTimeout(() => toast.classList.remove("shown"), long ? 4200 : 1800);
  };
  const file = (frame, extension) => `${frame.slug}.${extension}`;
  const save = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const source = (frame) => frame.element.mvSource?.value ?? frame.element.getAttribute(frame.live ? "srcdoc" : "src") ?? "";
  const png = (frame) =>
    new Promise((resolve, reject) => {
      view.mount(frame, true);
      const image = frame.element;
      if (!image.complete) {
        image.addEventListener("load", () => png(frame).then(resolve, reject), { once: true });
        image.addEventListener("error", () => reject(Error("Image failed")), { once: true });
        return;
      }
      const width = image.naturalWidth || Number(image.getAttribute("width"));
      const height = image.naturalHeight || Number(image.getAttribute("height"));
      const density = Math.max(0.1, Math.min(2, Math.sqrt(16_000_000 / Math.max(1, width * height))));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      const context = canvas.getContext("2d");
      if (!context) return reject(Error("No canvas"));
      try {
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("Empty image"))), "image/png");
      } catch (error) {
        reject(error);
      }
    });
  const svg = (frame) => {
    const url = source(frame);
    const comma = url.indexOf(",");
    const data = url.slice(comma + 1);
    const text = /;base64,/.test(url.slice(0, comma + 1)) ? atob(data) : decodeURIComponent(data);
    return new Blob([text], { type: "image/svg+xml" });
  };
  const link = (frame) => {
    const url = new URL(location.href);
    url.hash = frame ? `frame=${encodeURIComponent(frame.slug)}` : "";
    return url.href;
  };
  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const field = document.createElement("textarea");
      field.value = text;
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.append(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      return copied;
    }
  };
  view.actions = {
    async downloadPng(frame) {
      try {
        save(await png(frame), file(frame, "png"));
      } catch {
        view.toast("This browser can't make a PNG of this frame. Download the SVG instead.", true);
      }
    },
    downloadSvg(frame) {
      save(svg(frame), file(frame, "svg"));
    },
    downloadHtml(frame) {
      save(new Blob([source(frame)], { type: "text/html" }), file(frame, "html"));
    },
    async copyImage(frame) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": png(frame) })]);
        view.toast("Image copied");
      } catch {
        view.toast("This browser can't copy images. Download the PNG instead.", true);
      }
    },
    async copyLink(frame) {
      view.toast((await copyText(link(frame))) ? "Link copied" : "Couldn't copy the link");
    },
  };
  view.activate = (frame) => {
    if (view.active === frame) return;
    view.deactivate();
    view.active = frame;
    view.mount(frame, true);
    frame.fig.classList.add("on");
    frame.done.hidden = false;
    frame.element.removeAttribute("tabindex");
    frame.element.focus();
  };
  view.deactivate = () => {
    const frame = view.active;
    if (!frame) return;
    view.active = null;
    frame.fig.classList.remove("on");
    frame.done.hidden = true;
    frame.element.setAttribute("tabindex", "-1");
  };
  for (const frame of view.frames) {
    if (!frame.done) continue;
    frame.done.addEventListener("click", (event) => {
      event.stopPropagation();
      view.deactivate();
      frame.fig.focus({ preventScroll: true });
    });
  }
}
