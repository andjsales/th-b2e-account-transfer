// popup.js
function fmtPhone(raw) {
  const d = (raw || "").replace(/\D/g, "");
  if (d.length === 11 && d[0] === "1") return fmtPhone(d.slice(1));
  if (d.length === 10) return `(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6)}`;
  return raw || "";
}

function row(k, v) {
  return `<div class="row"><span class="k">${k}</span><span class="v" title="${v}">${v || "\u2014"}</span></div>`;
}

async function render() {
  const { captured } = await chrome.storage.local.get("captured");
  const body = document.getElementById("body");
  if (!captured) {
    body.innerHTML = '<div class="empty">Nothing captured yet.</div>';
    return;
  }
  body.innerHTML =
    row("First", captured.firstName) +
    row("Last", captured.lastName) +
    row("Mobile", fmtPhone(captured.phone)) +
    row("Email", captured.email);
}

document.getElementById("clear").addEventListener("click", async () => {
  await chrome.storage.local.remove("captured");
  render();
});

render();
