// background.js
// Content scripts can't call chrome.downloads, so the capture side sends the
// photo URL here and we save it to the user's Downloads folder, named after the
// worker. This makes the manual StaffConnect upload a single "pick file" step.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "downloadPhoto" && msg.url) {
        const ext = (msg.url.split("?")[0].match(/\.(png|jpe?g|webp)$/i) || [".png"])[0];
        const safe = (msg.filename || "worker").replace(/[^a-z0-9_\-]+/gi, "_");
        chrome.downloads.download({
            url: msg.url,
            filename: `roster/${safe}${ext}`,
            saveAs: false,
            conflictAction: "uniquify",
        });
    }

    // Geocode a "City, ST" string to {lat,lng} via OpenStreetMap Nominatim.
    if (msg && msg.type === "geocode" && msg.query) {
        const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q="
            + encodeURIComponent(msg.query);
        fetch(url, { headers: { "Accept": "application/json" } })
            .then(r => r.json())
            .then(j => sendResponse(j && j[0] ? { lat: +j[0].lat, lng: +j[0].lon } : null))
            .catch(() => sendResponse(null));
        return true;
    }

    // Live duplicate check: search by email first, and if that finds nobody, fall
    // back to searching by name (applicants often use a different email in B2E
    // than on Trusted Herd). Runs from the background so the Trusted Herd page can
    // call cross-origin.
    // Fetch a (cross-origin) image and hand it back as a data URL. Used to pull
    // the Trusted Herd photo so it can be re-uploaded to B2E.
    if (msg && msg.type === "fetchPhoto" && msg.url) {
        fetch(msg.url)
            .then(r => r.blob())
            .then(blob => new Promise((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(blob);
            }))
            .then(dataUrl => sendResponse(dataUrl ? { ok: true, dataUrl } : { ok: false }))
            .catch(() => sendResponse({ ok: false }));
        return true;
    }

    // The b2epromo content script announces its tab id so we can route checks
    // through it (same-origin, carries the session cookie the API needs).
    if (msg && msg.type === "scHere" && sender && sender.tab) {
        chrome.storage.local.set({ scTabId: sender.tab.id });
        return;
    }

    // Live duplicate check: forward to the b2epromo tab so the search runs in the
    // same session context as the working search box (cookie + token). A raw
    // background fetch gets 200 but empty results because it carries no cookie.
    if (msg && msg.type === "checkUser" && msg.email) {
        chrome.storage.local.get("scTabId").then(({ scTabId }) => {
            if (scTabId == null) { sendResponse({ error: "notab" }); return; }
            chrome.tabs.sendMessage(scTabId, { type: "scSearch", email: msg.email, name: msg.name }, (resp) => {
                if (chrome.runtime.lastError || !resp) { sendResponse({ error: "notab" }); return; }
                sendResponse(resp);
            });
        });
        return true;
    }
});
