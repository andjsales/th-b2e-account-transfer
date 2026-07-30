// this runs on both trustedherd and b2e, branching by hostname
//
// b2e: 
// "Sync roster" harvests every existing user's email into storage. 
// "Fill from capture" fills the Create User form.
// 
// Trusted Herd : 
// "Capture worker" reads name/phone/email + downloads photo,
//                  AND checks the captured email against the synced roster so
//                  you see "already in B2E" or "safe to add" right here.
//
// Because b2e has no API, the trustedherd side check reads the most recent LOCAL COPY of the
// roster. 

const BRAND = "#6d3be4";
const RADIUS_MI = 50; // work-area range for city matching

/* ---------- shared ---------- */

function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
}

function formatPhone(raw) {
    const d = (raw || "").replace(/\D/g, "");
    if (d.length === 11 && d[0] === "1") return formatPhone(d.slice(1));
    if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
    return raw || "";
}

const wait = (ms) => new Promise(r => setTimeout(r, ms));

function makeButton(label, bottom = 20) {
    const btn = document.createElement("button");
    btn.textContent = label;
    Object.assign(btn.style, {
        position: "fixed", bottom: bottom + "px", right: "20px", zIndex: 2147483647,
        padding: "11px 18px", background: BRAND, color: "#fff", border: "none",
        borderRadius: "10px", fontSize: "14px", fontWeight: "600", cursor: "pointer",
        boxShadow: "0 4px 14px rgba(0,0,0,.25)", fontFamily: "system-ui, sans-serif",
    });
    return btn;
}

function flash(btn, text, ok = true, ms = 2200) {
    const original = btn.dataset.label;
    btn.textContent = text;
    btn.style.background = ok ? "#1a9c54" : "#c0392b";
    setTimeout(() => { btn.textContent = original; btn.style.background = BRAND; }, ms);
}

async function getRoster() {
    const { rosterEmails, rosterSyncedAt } =
        await chrome.storage.local.get(["rosterEmails", "rosterSyncedAt"]);
    return { set: new Set((rosterEmails || []).map(e => e.toLowerCase())), at: rosterSyncedAt };
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/* ================= TRUSTED HERD ================= */

function extractApplicant() {
    const drawer = document.querySelector(".mantine-Drawer-body") || document;
    const fullName = (drawer.querySelector('[data-size="lg"][style*="capitalize"]')
        ?.textContent || "").trim();
    const [first, ...rest] = fullName.split(/\s+/);
    const byLabel = (label) => {
        const b = [...drawer.querySelectorAll("p b")]
            .find(el => el.textContent.trim().toUpperCase().startsWith(label));
        return b ? b.parentElement.textContent.replace(b.textContent, "").trim() : "";
    };
    const photo = drawer.querySelector("img.mantine-Avatar-image")?.src
        || drawer.querySelector('img[src*="/person/"]')?.src || "";
    // Location: the map-pin text, e.g. "250 Brownsburg Road East, New Hope, PA".
    // Anchor on the address shape (ends with ", XX" state abbreviation).
    const locEl = [...drawer.querySelectorAll("p.mantine-Text-root, p")]
        .find(p => /,\s*[A-Z]{2}\b/.test((p.textContent || "").trim()));
    return {
        firstName: first || "", lastName: rest.join(" "),
        phone: byLabel("CELL"), email: byLabel("EMAIL"),
        photoUrl: photo, location: locEl ? locEl.textContent.trim() : "",
        capturedAt: new Date().toISOString(),
    };
}

// Returns "exists" | "new" | "unsynced"
async function rosterStatus(email) {
    const { set } = await getRoster();
    if (set.size === 0) return "unsynced";
    return set.has((email || "").toLowerCase()) ? "exists" : "new";
}

async function liveCheck(email, name) {
    const r = await new Promise(res => chrome.runtime.sendMessage({ type: "checkUser", email, name }, res));
    console.log("[Roster Bridge] check", email, "name:", name || "", "\u2192", JSON.stringify(r));
    if (r && r.nameMatches && r.nameMatches.length) console.table(r.nameMatches);
    return r;
}

function reportCheck(btn, r, prefix) {
    if (!r) flash(btn, `${prefix} (check failed \u2014 retry)`, false, 3000);
    else if (r.error === "notab") flash(btn, "must have a b2epromo tab to check", false, 3800);
    else if (r.error === "notoken") flash(btn, "no b2e token \u2014 open/reload b2epromo", false, 3500);
    else if (r.error === "expired") flash(btn, "b2e login expired \u2014 reload b2epromo", false, 3500);
    else if (r.error) flash(btn, `${prefix} (check failed)`, false, 3000);
    else if (r.exists) flash(btn, "\u26a0 profile already in B2E (check thru email)", false, 3500);
    else if (r.nameMatches && r.nameMatches.length)
        flash(btn, `\u26a0 no email hit \u2014 ${r.nameMatches.length} by name (see console)`, false, 4500);
    else flash(btn, `${prefix} \u2014 not in B2E`, true);
}
async function captureApplicantData(btn, { doCheck = false, prefix = "" } = {}) {
    const data = extractApplicant();
    if (!data.firstName && !data.email) { flash(btn, "open a profile first", false); return null; }
    await chrome.storage.local.set({ captured: data });
    if (data.photoUrl) chrome.runtime.sendMessage({
        type: "downloadPhoto", url: data.photoUrl,
        filename: `${data.firstName}_${data.lastName}`,
    });
    if (!doCheck) return data;

    const r = await liveCheck(data.email, `${data.firstName} ${data.lastName}`.trim());
    reportCheck(btn, r, prefix);
    return { data, r };
}
function initTrustedHerd() {
    const cap = makeButton("extract data", 20);
    cap.id = "__th_capture__"; cap.dataset.label = cap.textContent;
    cap.addEventListener("click", async () => {
        await captureApplicantData(cap, { doCheck: true, prefix: "finished extracting > import data on b2e website" });
    });
    document.body.appendChild(cap);

    const chk = makeButton("check b2e database", 70);
    chk.id = "__th_check__"; chk.dataset.label = chk.textContent;
    chk.addEventListener("click", async () => {
        const a = extractApplicant();
        if (!a.email) { flash(chk, "open a profile first", false); return; }
        chk.textContent = "checking";
        const r = await liveCheck(a.email, `${a.firstName} ${a.lastName}`.trim());
        reportCheck(chk, r, "\u2713");
    });
    document.body.appendChild(chk);

    let lastAutoCheckKey = "";
    let autoCheckTimer = null;

    const queueAutoCheck = () => {
        const a = extractApplicant();
        if (!a.email) return;

        const key = `${(a.email || "").toLowerCase()}|${(a.firstName || "").toLowerCase()}|${(a.lastName || "").toLowerCase()}`;
        if (key === lastAutoCheckKey) return;
        lastAutoCheckKey = key;

        clearTimeout(autoCheckTimer);
        autoCheckTimer = setTimeout(async () => {
            chk.textContent = "checking";
            const r = await liveCheck(a.email, `${a.firstName} ${a.lastName}`.trim());
            const shouldAutoExtract = !r?.error && !r?.exists && !(r?.nameMatches && r.nameMatches.length);
            if (shouldAutoExtract) {
                await captureApplicantData(cap);
                flash(cap, "extracted → ready to import", true, 3000);
                chk.textContent = chk.dataset.label;
                chk.style.background = BRAND;
            } else {
                reportCheck(chk, r, "✓");
            }
        }, 400);
    };

    const drawerObserver = new MutationObserver(() => {
        const drawer = document.querySelector(".mantine-Drawer-body");
        if (drawer && drawer.textContent.trim()) queueAutoCheck();
    });
    drawerObserver.observe(document.body, { childList: true, subtree: true, characterData: true });

}

/* ================= STAFFCONNECT ================= */

function fieldLabel(el) {
    const bits = [el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.getAttribute("name")];
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) bits.push(l.innerText); }
    const wrap = el.closest("mat-form-field, .mat-form-field, .field, div");
    if (wrap) { const ml = wrap.querySelector("mat-label, label"); if (ml) bits.push(ml.innerText); }
    return bits.filter(Boolean).join(" ").toLowerCase();
}

function fillStaffConnect(btn, data) {
    let scope = document;
    const heading = [...document.querySelectorAll("h1,h2,h3,div,span")]
        .find(e => e.textContent.trim() === "Create User");
    if (heading) scope = heading.closest("mat-dialog-container, .modal, .cdk-overlay-pane, div") || document;
    const inputs = [...scope.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea')]
        .filter(el => el.offsetParent !== null && !el.disabled && !el.readOnly);
    const wants = [
        { keys: ["first name"], value: data.firstName },
        { keys: ["last name"], value: data.lastName },
        { keys: ["mobile", "phone", "cell"], value: formatPhone(data.phone) },
        { keys: ["email", "e-mail"], value: data.email },
        { keys: ["password"], value: "12345678" },
    ];
    let filled = 0;
    for (const want of wants) {
        if (!want.value) continue;
        const target = inputs.find(el => { const l = fieldLabel(el); return want.keys.some(k => l.includes(k)); });
        if (target) {
            setNativeValue(target, want.value);
            target.style.outline = "2px solid " + BRAND;
            setTimeout(() => (target.style.outline = ""), 1400);
            filled++;
        }
    }
    return filled;
}

// The user list is SERVER-PAGINATED (e.g. "Showing 1 to 100 of 7215"), not an
// infinite scroll. So we harvest each page, click Next, and repeat until the
// "Showing X to Y of TOTAL" odometer says we've reached the end.

// Read the paginator's "Showing A to B of C" text. Returns {to, total} or null.
// Handles "Showing 1 to 100 of 7215" and "1 - 100 of 7215" style footers.
function pageProgress() {
    const m = document.body.innerText.match(/(\d[\d,]*)\s*(?:to|\u2013|\u2014|-)\s*(\d[\d,]*)\s+of\s+(\d[\d,]*)/i);
    if (!m) return null;
    return { to: +m[2].replace(/,/g, ""), total: +m[3].replace(/,/g, "") };
}

function isDisabled(el) {
    if (!el) return true;
    const li = el.closest("li");
    return el.disabled || el.getAttribute("aria-disabled") === "true"
        || el.classList.contains("disabled") || (li && li.classList.contains("disabled"));
}

// StaffConnect uses ngx-datatable: the next arrow is <i class="datatable-icon-right">.
function findNextButton() {
    const dt = document.querySelector(".datatable-icon-right");
    if (dt) return dt.closest("a, button, [role='button'], li") || dt.parentElement;
    const direct = document.querySelector(
        'button[aria-label*="next" i], a[aria-label*="next" i], .mat-paginator-navigation-next');
    if (direct) return direct;
    return [...document.querySelectorAll("button, a, [role='button']")].find(b => {
        const t = (b.textContent || "").trim();
        const icon = b.querySelector("mat-icon, .mat-icon, i")?.textContent?.trim() || "";
        return t === ">" || t === "\u203a" || t === "\u2192" || /chevron_right|arrow_forward/.test(icon);
    });
}

// A footer-independent fingerprint of the current page: footer "to" number plus
// the first email rendered. If EITHER changes after a click, the page turned.
function pageSignature() {
    const firstEmail = (document.body.innerText.match(EMAIL_RE) || [])[0] || "";
    const p = pageProgress();
    return (p ? p.to : "") + "|" + firstEmail;
}

// Dispatch a real mouse sequence. ngx-datatable binds (click) on the <a>, but
// some handlers only fire on a full mousedown/mouseup/click, so we send all three.
function realClick(el) {
    for (const type of ["mousedown", "mouseup", "click"]) {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
}

async function syncRoster(btn) {
    const seen = new Set();
    const harvest = () =>
        (document.body.innerText.match(EMAIL_RE) || []).forEach(e => seen.add(e.toLowerCase()));

    let guard = 0;
    while (guard++ < 500) {
        harvest();
        const p = pageProgress();
        if (btn) btn.textContent = p ? `Syncing ${p.to}/${p.total}\u2026` : `Syncing\u2026 ${seen.size}`;

        if (p && p.to >= p.total) break;         // reached the last page by count
        const next = findNextButton();
        if (isDisabled(next)) break;             // no next / arrow disabled on last page

        const sig = pageSignature();
        realClick(next);
        // wait for the page to actually change (footer number OR first row changes)
        let advanced = false;
        for (let w = 0; w < 30; w++) {
            await wait(140);
            if (pageSignature() !== sig) { advanced = true; break; }
        }
        if (!advanced) break;                      // safety: couldn't advance, stop
        await wait(120);
    }

    const emails = [...seen];
    await chrome.storage.local.set({ rosterEmails: emails, rosterSyncedAt: new Date().toISOString() });
    return { count: emails.length, progress: pageProgress() };
}

/* ---- direct API create (POST /api/user) ---- */

// The login token lives in the page's storage. It's usually localStorage
// "accessToken", but apps sometimes nest it inside a JSON blob or use another
// key, so we also scan every storage value for a JWT (three dot-separated
// base64url chunks starting "eyJ").
function getToken() {
    const jwtRe = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
    try {
        const direct = localStorage.getItem("accessToken");
        if (direct) { const m = direct.match(jwtRe); if (m) return m[0]; }
        for (const store of [localStorage, sessionStorage]) {
            for (let i = 0; i < store.length; i++) {
                const v = store.getItem(store.key(i));
                if (v) { const m = v.match(jwtRe); if (m) return m[0]; }
            }
        }
    } catch (e) { }
    return "";
}

// Fetch the Trusted Herd photo bytes and upload them to B2E's photo endpoint.
// This is the "service entrance" that bypasses the file-picker: we build the
// multipart form ourselves instead of touching <input type=file>.
async function apiUploadPhoto(userId, photoUrl, firstName, lastName) {
    const token = getToken();
    if (!token) return { ok: false, error: "no token" };
    if (!userId) return { ok: false, error: "no user id" };
    if (!photoUrl) return { ok: false, error: "no photo url" };
    try {
        // Cross-origin fetch of files.trustedherd.com goes through the background
        // (it has host permissions); a page fetch would be blocked by CORS.
        const dataUrl = await new Promise(res =>
            chrome.runtime.sendMessage({ type: "fetchPhoto", url: photoUrl }, res));
        if (!dataUrl || !dataUrl.ok) return { ok: false, error: "couldn't fetch photo" };

        // Turn the returned data URL back into bytes.
        const blob = await (await fetch(dataUrl.dataUrl)).blob();
        const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
        const name = `${firstName}_${lastName}`.replace(/[^a-z0-9_\-]+/gi, "_") + "." + ext;

        const form = new FormData();
        form.append("photo[]", blob, name);   // field name must be photo[]
        const res = await fetch(`/api/profile/${userId}/photo`, {
            method: "POST",
            headers: { "Authorization": "Bearer " + token }, // no Content-Type: browser sets the boundary
            body: form,
        });
        return { ok: res.ok, status: res.status };
    } catch (e) {
        return { ok: false, error: String(e) };
    }
}

async function apiCreateUser(payload) {
    const token = getToken();
    if (!token) return { ok: false, error: "No accessToken found \u2014 log in to b2epromo first." };
    try {
        const res = await fetch("/api/user", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
            body: JSON.stringify(payload),
        });
        let body = null; try { body = await res.json(); } catch (e) { }
        return { ok: res.status === 201 || res.ok, status: res.status, body };
    } catch (e) {
        return { ok: false, error: String(e) };
    }
}

// Same-origin lookup by email (used to warn before creating a duplicate).
async function apiFindByEmail(email) {
    const token = getToken();
    if (!token) return { error: "notoken" };
    try {
        const filters = JSON.stringify(["utype:=:all", null, "search:=:" + email]);
        const res = await fetch("/api/users/5/0/" + encodeURIComponent(filters),
            { headers: { "Authorization": "Bearer " + token } });
        if (res.status === 401) return { error: "expired" };
        const j = await res.json().catch(() => null);
        const data = (j && j.data) || [];
        const exact = data.find(u => (u.email || "").toLowerCase() === email.toLowerCase());
        return { exists: !!exact, count: (j && j.total_counts) || data.length, user: exact || data[0] || null };
    } catch (e) { return { error: String(e) }; }
}

// Same-origin search run ON b2epromo (so it carries the session cookie the API
// needs). Called via a message from the background when the Trusted Herd side
// asks for a check. Searches email, then falls back to name.
async function scSearch(email, name) {
    const token = getToken();
    const doSearch = async (term) => {
        const filters = JSON.stringify(["utype:=:all", null, "search:=:" + term]);
        const res = await fetch("/api/users/25/0/" + encodeURIComponent(filters), {
            headers: token ? { "Authorization": "Bearer " + token } : {},
            credentials: "include",
        });
        if (res.status === 401) return { _401: true };
        const j = await res.json().catch(() => null);
        return { status: res.status, data: (j && j.data) || [], total: (j && j.total_counts) || 0 };
    };
    try {
        const q = (email || "").trim().toLowerCase();
        const byEmail = await doSearch(email);
        if (byEmail._401) return { error: "expired" };
        const exact = byEmail.data.find(u => (u.email || "").trim().toLowerCase() === q);
        let nameMatches = [];
        if (!exact && name && name.trim().length > 1) {
            const byName = await doSearch(name.trim());
            if (!byName._401) nameMatches = byName.data.map(u => ({ fname: u.fname, lname: u.lname, email: u.email }));
        }
        return {
            exists: !!exact, count: byEmail.total, user: exact || null,
            nameMatches, _status: byEmail.status, _emails: byEmail.data.map(u => u.email),
        };
    } catch (e) { return { error: String(e) }; }
}

// Preview + confirm before anything is sent. Sex is required by the API but
// isn't in the captured data, so it must be chosen here.
function showCreateOverlay(captured) {
    if (document.getElementById("__api_overlay__")) return;
    const mob = formatPhone(captured.phone);
    const wrap = document.createElement("div");
    wrap.id = "__api_overlay__";
    Object.assign(wrap.style, {
        position: "fixed", inset: "0", zIndex: 2147483647, background: "rgba(0,0,0,.45)",
        display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "system-ui, sans-serif",
    });
    wrap.innerHTML =
        '<div style="background:#fff;color:#1f2937;width:360px;max-width:92vw;border-radius:14px;padding:20px;box-shadow:0 10px 40px rgba(0,0,0,.3)">'
        + '<div style="font-size:16px;font-weight:700;margin-bottom:10px">Create new profile:</div>'
        + '<div style="font-size:13px;line-height:1.7;border:1px solid #eee;border-radius:8px;padding:10px 12px;margin-bottom:12px">'
        + '<div><b>Name:</b> ' + (captured.firstName || "") + " " + (captured.lastName || "") + '</div>'
        + '<div><b>Email:</b> ' + (captured.email || "\u2014") + '</div>'
        + '<div><b>Mobile:</b> ' + (mob || "\u2014") + '</div>'
        + '<div><b>Password:</b> 12345678</div></div>'
        + '<div style="font-size:13px;font-weight:600;margin-bottom:6px">Gender ? (required)</div>'
        + '<div style="display:flex;gap:8px;margin-bottom:12px">'
        + '<button data-sex="male" style="flex:1;padding:8px;border:1px solid #d1d5db;border-radius:8px;background:#f9fafb;cursor:pointer">Male</button>'
        + '<button data-sex="female" style="flex:1;padding:8px;border:1px solid #d1d5db;border-radius:8px;background:#f9fafb;cursor:pointer">Female</button></div>'
        + '<label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:14px;cursor:pointer">'
        + '<input type="checkbox" id="__welcome__" checked> Send welcome email</label>'
        + '<div style="display:flex;gap:8px">'
        + '<button id="__cancel__" style="flex:1;padding:9px;border:1px solid #d1d5db;border-radius:8px;background:#fff;cursor:pointer">Cancel</button>'
        + '<button id="__send__" style="flex:2;padding:9px;border:none;border-radius:8px;background:#6d3be4;color:#fff;font-weight:600;cursor:pointer" disabled>Select a gender</button></div>'
        + '<div id="__apimsg__" style="font-size:12px;color:#6b7280;margin-top:10px;min-height:16px"></div></div>';
    document.body.appendChild(wrap);

    let sex = null;
    const send = wrap.querySelector("#__send__");
    wrap.querySelectorAll("[data-sex]").forEach(b => b.addEventListener("click", () => {
        sex = b.dataset.sex;
        wrap.querySelectorAll("[data-sex]").forEach(x => { x.style.background = "#f9fafb"; x.style.borderColor = "#d1d5db"; });
        b.style.background = "#ede9fe"; b.style.borderColor = "#6d3be4";
        send.disabled = false; send.textContent = "Create user";
    }));
    wrap.querySelector("#__cancel__").addEventListener("click", () => wrap.remove());
    send.addEventListener("click", async () => {
        if (!sex) return;
        const msg = wrap.querySelector("#__apimsg__");
        // First click: warn if this email already exists. Second click overrides.
        if (!wrap.dataset.dupok && captured.email) {
            send.disabled = true; send.textContent = "Checking\u2026";
            const dup = await apiFindByEmail(captured.email);
            if (dup && dup.exists) {
                const st = dup.user && dup.user.user_status && dup.user.user_status.sname;
                msg.style.color = "#c0392b";
                msg.textContent = "\u26a0 Already in B2E" + (st ? " (" + st + ")" : "") + ". Click again to create anyway.";
                wrap.dataset.dupok = "1"; send.disabled = false; send.textContent = "Create anyway";
                return;
            }
            wrap.dataset.dupok = "1";
        }
        send.disabled = true; send.textContent = "Creating\u2026";
        const payload = {
            lvl: "staff", fname: captured.firstName, lname: captured.lastName, sex,
            email: captured.email, mob, password: "12345678",
            welcome_email: wrap.querySelector("#__welcome__").checked ? 1 : 0,
        };
        const r = await apiCreateUser(payload);
        if (r.ok) {
            // Dig the new user's id out of the create response.
            const newId = r.body && (r.body.id
                || (r.body.data && (Array.isArray(r.body.data) ? r.body.data[0]?.id : r.body.data.id)));
            msg.style.color = "#1a9c54"; msg.textContent = "\u2713 Created (" + r.status + ").";
            send.textContent = "Created \u2713";
            wrap.querySelector("#__cancel__").textContent = "Done";

            // If we captured a photo and have an id, upload it automatically.
            if (captured.photoUrl && newId) {
                msg.textContent = "\u2713 Created. Uploading photo\u2026";
                const up = await apiUploadPhoto(newId, captured.photoUrl, captured.firstName, captured.lastName);
                if (up.ok) msg.textContent = "\u2713 Created + photo uploaded.";
                else msg.textContent = "\u2713 Created. Photo failed (" + (up.error || up.status) + ") \u2014 upload manually.";
            } else {
                msg.textContent = "\u2713 Created.";
            }

            // Auto-assign nearby work areas (markets within range of their address).
            if (newId && captured.location) {
                msg.textContent += " Assigning work areas\u2026";
                const wa = await assignNearbyWorkAreas(newId, captured.location);
                if (wa.ok && wa.count > 0) msg.textContent = msg.textContent.replace(" Assigning work areas\u2026", "") + " + " + wa.count + " work area" + (wa.count > 1 ? "s" : "") + ". Safe to close.";
                else if (wa.ok) msg.textContent = msg.textContent.replace("Assigning work areas\u2026", "no nearby work areas. Safe to close.");
                else msg.textContent = msg.textContent.replace("Assigning work areas\u2026", "work areas failed (" + wa.reason + "). Safe to close.");
            } else {
                msg.textContent += " Safe to close.";
            }
        } else if (r.status === 401) {
            msg.style.color = "#c0392b"; msg.textContent = "Token expired \u2014 reload b2epromo to re-login, then retry.";
            send.disabled = false; send.textContent = "Retry";
        } else {
            const detail = r.error || (r.body && (r.body.message || JSON.stringify(r.body))) || "";
            msg.style.color = "#c0392b"; msg.textContent = "Failed (" + (r.status || "no response") + "). " + detail;
            send.disabled = false; send.textContent = "Retry";
        }
    });
}

function initStaffConnect() {
    // Cache the login token so the Trusted Herd side can run live duplicate checks.
    const t = getToken();
    if (t) chrome.storage.local.set({ scToken: t, scTokenAt: Date.now() });

    // Announce this tab + handle search requests routed here from Trusted Herd.
    chrome.runtime.sendMessage({ type: "scHere" });
    if (!window.__scListenerAdded) {
        window.__scListenerAdded = true;
        chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
            if (msg && msg.type === "scSearch") {
                scSearch(msg.email, msg.name).then(sendResponse).catch(e => sendResponse({ error: String(e) }));
                return true;
            }
        });
    }

    const api = makeButton("import profile via api", 40);
    api.id = "__sc_api__"; api.dataset.label = api.textContent;
    api.addEventListener("click", async () => {
        const { captured } = await chrome.storage.local.get("captured");
        if (!captured || !captured.firstName) { flash(api, "Nothing captured yet", false); return; }
        showCreateOverlay(captured);
    });
    document.body.appendChild(api);

    api.style.position = "fixed";
    api.style.left = "10px";
    api.style.right = "auto";
}

/* ---- city matching (haversine + checkbox clicking) ---- */

function haversineMiles(lat1, lon1, lat2, lon2) {
    const R = 3958.8, rad = (x) => x * Math.PI / 180;
    const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
    const s = Math.sin(dLat / 2) ** 2
        + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
}

function findCheckboxByLabel(text) {
    return [...document.querySelectorAll("label.mat-checkbox-layout")]
        .find(l => (l.querySelector(".mat-checkbox-label")?.textContent || "").trim() === text);
}

/* ---- work areas by API (assign nearby markets after create) ---- */

async function nearbyWorkAreaIds(location) {
    if (!location) return { ids: [], names: [] };
    const parts = location.split(",").map(s => s.trim()).filter(Boolean);
    let query = (parts.length >= 2 ? parts.slice(-2).join(", ") : location)
        .replace(/\b\d{5}(-\d{4})?\b/, "").trim();
    const cacheKey = "geo:" + query.toLowerCase();
    let coords = (await chrome.storage.local.get(cacheKey))[cacheKey];
    if (!coords) {
        coords = await new Promise(res =>
            chrome.runtime.sendMessage({ type: "geocode", query: query + ", USA" }, res));
        if (coords) await chrome.storage.local.set({ [cacheKey]: coords });
    }
    if (!coords) return { ids: [], names: [], noGeo: true, query };
    const ids = [], names = [];
    for (const [label, arr] of Object.entries(self.B2E_CITY_COORDS || {})) {
        const [lat, lng, wid] = arr;
        if (wid && haversineMiles(coords.lat, coords.lng, lat, lng) <= RADIUS_MI) {
            ids.push(wid); names.push(label);
        }
    }
    return { ids, names, query };
}

async function apiSetWorkArea(userId, workAreaId) {
    const token = getToken();
    if (!token) return false;
    try {
        const res = await fetch(`/api/profile/${userId}/workArea`, {
            method: "PUT",
            headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
            body: JSON.stringify({ work_area_id: workAreaId, set: 1 }),
        });
        return res.ok;
    } catch (e) { return false; }
}

async function assignNearbyWorkAreas(userId, location) {
    const { ids, names, noGeo, query } = await nearbyWorkAreaIds(location);
    if (noGeo) return { ok: false, reason: `couldn't locate ${query}` };
    if (!ids.length) return { ok: true, count: 0 };
    let done = 0;
    for (const wid of ids) {
        if (await apiSetWorkArea(userId, wid)) done++;
        await wait(150);
    }
    console.log("[Roster Bridge] work areas for", userId, "\u2192 assigned", done, "of", names.length, names);
    return { ok: true, count: done };
}

async function matchCities(btn) {
    const { captured } = await chrome.storage.local.get("captured");
    if (!captured || !captured.location) { flash(btn, "no worker location captured", false, 3000); return; }

    // Reduce the address to "City, ST" and strip any ZIP.
    const parts = captured.location.split(",").map(s => s.trim()).filter(Boolean);
    let query = (parts.length >= 2 ? parts.slice(-2).join(", ") : captured.location)
        .replace(/\b\d{5}(-\d{4})?\b/, "").trim();

    // Geocode (cached in storage so repeat lookups don't re-hit the API).
    const cacheKey = "geo:" + query.toLowerCase();
    let coords = (await chrome.storage.local.get(cacheKey))[cacheKey];
    if (!coords) {
        btn.textContent = "Locating\u2026";
        coords = await new Promise(res =>
            chrome.runtime.sendMessage({ type: "geocode", query: query + ", USA" }, res));
        if (coords) await chrome.storage.local.set({ [cacheKey]: coords });
    }
    if (!coords) { flash(btn, `Couldn't locate ${query}`, false, 3000); return; }

    // Find every B2E city within 100 miles.
    const near = [];
    for (const [label, [lat, lng]] of Object.entries(self.B2E_CITY_COORDS || {})) {
        if (haversineMiles(coords.lat, coords.lng, lat, lng) <= RADIUS_MI) near.push(label);
    }

    // Check the matching boxes that are present and not already checked.
    let checked = 0; const missing = [];
    for (const label of near) {
        const el = findCheckboxByLabel(label);
        if (!el) { missing.push(label); continue; }
        const input = el.querySelector("input.mat-checkbox-input");
        const already = input && (input.getAttribute("aria-checked") === "true" || input.checked);
        if (!already) { realClick(el.querySelector(".mat-checkbox-inner-container") || el); checked++; }
    }

    console.log("[Roster Bridge] worker:", query, coords,
        `\n  within ${RADIUS_MI}mi:`, near, "\n  checked:", checked, "\n  not on page:", missing);
    flash(btn, `\u2713 ${checked} checked / ${near.length} near`, true, 4000);
}

/* ================= router ================= */

function boot() {
    if (document.getElementById("__th_capture__") || document.getElementById("__sc_api__")) return; const host = location.hostname;
    if (host.includes("trustedherd.com")) initTrustedHerd();
    else if (host.includes("staffconnect-app.com")) initStaffConnect();
}
new MutationObserver(() => boot()).observe(document.documentElement, { childList: true, subtree: true });
boot();
