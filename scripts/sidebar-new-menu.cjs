/** A renderer expression that opens the sidebar footer's + menu and clicks its row (`New Chat` or `Add Project…`). */
function pickSidebarNew(title) {
  return `(async () => {
    document.querySelector("[data-sidebar-new]").click();
    for (let tries = 0; tries < 300; tries += 1) {
      const row = [...document.querySelectorAll("[data-sidebar-new-menu] [data-menu-row]")].find((node) => node.textContent.startsWith(${JSON.stringify(title)}));
      if (row) return row.click();
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error("The sidebar + menu never showed " + ${JSON.stringify(title)});
  })()`;
}

module.exports = { NEW_CHAT: pickSidebarNew("New Chat"), ADD_PROJECT: pickSidebarNew("Add Project") };
