const assert = require("node:assert/strict");

async function checkSidebarFolders({ choose, evaluate, waitFor, window }) {
  const rows = "[data-sidebar-folder-item]";
  const keys = () => evaluate(`Array.from(document.querySelectorAll('${rows}'), row => row.dataset.sidebarFolderItem)`);
  const item = (key) => `document.querySelector('[data-sidebar-folder-item="'+CSS.escape(${JSON.stringify(key)})+'"]')`;
  const drag = async (source, target, position) => {
    const point = async (selector, fraction) =>
      evaluate(`(() => {
      const el = ${selector}; el.scrollIntoView({block:"nearest"});
      const r = el.getBoundingClientRect(); return {x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height*${fraction})};
    })()`);
    const from = await point(item(source) + '.querySelector("[data-folder-handle]")', 0.5);
    window.webContents.sendInputEvent({ type: "mouseMove", ...from });
    window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...from });
    window.webContents.sendInputEvent({ type: "mouseMove", buttons: ["left"], x: from.x - 8, y: from.y });
    await waitFor('!!document.querySelector("[data-sidebar-folder-root]")');
    const to = await point(target ? item(target) : 'document.querySelector("[data-sidebar-folder-root]")', position);
    window.webContents.sendInputEvent({ type: "mouseMove", buttons: ["left"], ...to });
    window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...to });
    await evaluate("new Promise(requestAnimationFrame)");
  };
  for (const mode of ["By Project", "One list", "Title first"]) {
    await choose(mode);
    const [a, b] = (await keys()).filter((k) => !k.startsWith("folder:"));
    assert.ok(a && b, mode);
    const name = `Folder for ${mode}`;
    await evaluate('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "New folder").click()');
    await waitFor('document.activeElement?.getAttribute("aria-label") === "Folder name"');
    await window.webContents.insertText(name);
    await evaluate(`document.querySelector('input[aria-label="Folder name"]').form.requestSubmit()`);
    await waitFor(`Array.from(document.querySelectorAll('${rows} button[aria-expanded]')).some(b=>b.textContent.includes(${JSON.stringify(name)}))`);
    const [folder] = await keys();
    await drag(b, a, 0.1);
    assert.ok((await keys()).indexOf(b) < (await keys()).indexOf(a), mode + " root order");
    await drag(a, folder, 0.5);
    await drag(b, folder, 0.5);
    await drag(b, a, 0.1);
    assert.deepEqual((await keys()).slice(0, 3), [folder, b, a], mode + " folder order");
    const toggle = () => evaluate(item(folder) + '.querySelector("button").click()');
    await toggle();
    assert.ok(!(await keys()).includes(a) && !(await keys()).includes(b), mode + " collapsed");
    await toggle();
    await drag(b, null, 0.5);
    await toggle();
    assert.ok(!(await keys()).includes(a) && (await keys()).includes(b), mode + " moved outside: " + JSON.stringify(await keys()));
    await toggle();
    await drag(a, b, 0.1);
  }
}
module.exports = { checkSidebarFolders };
