const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
const PRICES = { "Check-up and Cleaning": 500, "Fillings and Restoration": 1000, "Braces and Alignment": 3000, "Teeth Whitening": 5000, "Tooth Extraction": 800, "Dental X-ray": 400, "Root Canal Treatment": 6000, "Dentures and Crowns": 8000 }; // placeholder prices
const peso = (n) => "₱" + Math.round(n).toLocaleString("en-PH");
const compact = (n) => (n >= 1000 ? "₱" + +(n / 1000).toFixed(1) + "k" : "₱" + n);
const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const day = (s) => new Date(s + "T00:00");
const fdate = (s) => day(typeof s === "string" ? s : iso(s)).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
const feeOf = (a) => a.fee ?? PRICES[a.service] ?? 0;
const appts = () => read("dc_appts", []);
const stock = () => read("dc_stock", []);
const badge = (text) => el("span", { className: "badge st-" + text.replace(/\s/g, "-"), textContent: text });
const empty = (t) => el("p", { className: "empty", textContent: t });
const cell = (...kids) => el("td", {}, ...kids);

/* ---------- Charts ---------- */
function bars(host, labels, vals, fmt = String) {
    host.textContent = "";
    const max = Math.max(...vals, 1);
    labels.forEach((l, i) => {
        const bar = el("div", { className: "bar" });
        bar.style.height = (vals[i] / max) * 78 + "%";
        host.append(el("div", { className: "col", title: l + ": " + fmt(vals[i]) }, el("span", { className: "val", textContent: fmt(vals[i]) }), bar, el("span", { className: "lab", textContent: l })));
    });
}
function hbars(host, rows) { // rows: [label, valueText, ratio 0-1, warn]
    host.textContent = "";
    if (!rows.length) return host.append(empty("No data yet."));
    rows.forEach(([name, text, ratio, warn]) => {
        const i = el("i"); i.style.width = Math.max(ratio * 100, 2) + "%";
        host.append(el("div", { className: "hrow" + (warn ? " low" : "") }, el("span", { textContent: name }), el("div", { className: "track" }, i), el("b", { textContent: text })));
    });
}

/* ---------- Dashboard (filters: days, weeks, months, years) ---------- */
let unit = "month", current = "dashboard";
function buckets(u) {
    const n = { day: 14, week: 12, month: 12, year: 5 }[u], t = new Date(), out = [];
    t.setHours(0, 0, 0, 0);
    for (let i = n - 1; i >= 0; i--) {
        let s, e, l;
        if (u === "day") { s = new Date(t); s.setDate(t.getDate() - i); e = new Date(s); e.setDate(s.getDate() + 1); l = s.toLocaleDateString("en", { month: "short", day: "numeric" }); }
        else if (u === "week") { s = new Date(t); s.setDate(t.getDate() - i * 7 - 6); e = new Date(s); e.setDate(s.getDate() + 7); l = s.toLocaleDateString("en", { month: "short", day: "numeric" }); }
        else if (u === "month") { s = new Date(t.getFullYear(), t.getMonth() - i, 1); e = new Date(t.getFullYear(), t.getMonth() - i + 1, 1); l = s.toLocaleDateString("en", { month: "short" }); }
        else { s = new Date(t.getFullYear() - i, 0, 1); e = new Date(t.getFullYear() - i + 1, 0, 1); l = String(s.getFullYear()); }
        out.push({ s, e, l });
    }
    return out;
}
function renderDash() {
    const bs = buckets(unit), from = bs[0].s, to = bs[bs.length - 1].e;
    const live = appts().filter((a) => a.status !== "Cancelled");
    const within = (a, b) => day(a.date) >= b.s && day(a.date) < b.e;
    const inRange = live.filter((a) => within(a, { s: from, e: to }));
    const per = bs.map((b) => live.filter((a) => within(a, b)));
    const pts = per.map((l) => new Set(l.map((a) => a.email)).size);
    const sales = per.map((l) => l.filter((a) => a.status === "Completed").reduce((s, a) => s + feeOf(a), 0));
    const items = stock(), low = items.filter((i) => i.qty <= i.min).length;

    $("rangeNote").textContent = "Showing " + fdate(from) + " to " + fdate(new Date(to.getTime() - 1)) + (appts().length ? "" : ". No appointments yet. Use Load sample data to preview the charts.");
    const kpi = (label, value) => el("div", { className: "kpi" }, el("span", { textContent: label }), el("strong", { textContent: value }));
    $("kpis").textContent = "";
    $("kpis").append(kpi("Patients", new Set(inRange.map((a) => a.email)).size), kpi("Appointments", inRange.length), kpi("Sales", peso(sales.reduce((x, y) => x + y, 0))), kpi("Low or out of stock", low));

    bars($("chPatients"), bs.map((b) => b.l), pts);
    bars($("chSales"), bs.map((b) => b.l), sales, compact);

    const count = {}; inRange.forEach((a) => (count[a.service] = (count[a.service] || 0) + 1));
    const top = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 8);
    hbars($("chTreat"), top.map(([n, v]) => [n, v, v / top[0][1]]));
    hbars($("chStock"), items.slice().sort((a, b) => a.qty / (a.min || 1) - b.qty / (b.min || 1)).slice(0, 8)
        .map((i) => [i.name, i.qty + " " + i.unit, Math.min(1, i.qty / ((i.min || 1) * 2)), i.qty <= i.min]));
}

/* ---------- Appointments ---------- */
function setStatus(id, status, fee) {
    const all = appts(), a = all.find((x) => x.id === id);
    a.status = status; if (fee != null) a.fee = fee;
    write("dc_appts", all); renderAppts();
}
function renderAppts() {
    const f = $("apptFilter").value, body = $("apptBody"); body.textContent = "";
    const list = appts().filter((a) => f === "All" || a.status === f).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    if (!list.length) return body.append(el("tr", {}, el("td", { colSpan: 7 }, empty("No appointments to show."))));
    list.forEach((a) => {
        const open = a.status === "Pending" || a.status === "Confirmed";
        const fee = el("input", { type: "number", min: 0, value: feeOf(a), ariaLabel: "Fee" });
        const btn = (text, status, cls = "btn-ghost") => el("button", { type: "button", className: "btn " + cls, textContent: text, onclick: () => setStatus(a.id, status, status === "Completed" ? Number(fee.value) || 0 : null) });
        const acts = [];
        if (a.status === "Pending") acts.push(btn("Confirm", "Confirmed", "btn-solid"));
        if (a.status === "Confirmed") acts.push(btn("Complete", "Completed", "btn-solid"), btn("No-show", "No-show"));
        if (open) acts.push(btn("Cancel", "Cancelled"));
        body.append(el("tr", {}, cell(fdate(a.date) + ", " + a.time), cell(a.patient), cell(a.dentist), cell(a.service),
            cell(a.status === "Confirmed" ? fee : peso(a.status === "Completed" ? feeOf(a) : 0)), cell(badge(a.status)), cell(...(acts.length ? acts : ["—"]))));
    });
}

/* ---------- Inquiries ---------- */
function renderInq() {
    const host = $("inqList"); host.textContent = "";
    const all = read("dc_inquiries", []).sort((a, b) => b.date.localeCompare(a.date));
    if (!all.length) return host.append(empty("No inquiries yet. Messages sent from the Contact page appear here."));
    all.forEach((q) => {
        const flip = el("button", {
            type: "button", className: "btn btn-ghost", textContent: q.status === "New" ? "Mark as replied" : "Mark as new", onclick: () => {
                const list = read("dc_inquiries", []); list.find((x) => x.id === q.id).status = q.status === "New" ? "Replied" : "New"; write("dc_inquiries", list); renderInq();
            }
        });
        host.append(el("article", { className: "card" },
            el("p", { className: "inq-head" }, el("strong", { textContent: q.name }), " ", el("a", { href: "mailto:" + q.email, textContent: q.email }), " ", el("small", { textContent: fdate(q.date.slice(0, 10)) }), " ", badge(q.status)),
            el("p", { className: "inq-msg", textContent: q.message }),
            el("a", { className: "btn btn-solid", href: "mailto:" + q.email + "?subject=" + encodeURIComponent("Re: your inquiry to DentaCare Clinic"), textContent: "Reply by email" }), " ", flip));
    });
}

/* ---------- Patients ---------- */
function patients() {
    const map = {}, info = read("dc_patients", {});
    read("dc_users", []).forEach((u) => (map[u.email] = { email: u.email, name: u.name, age: u.age ?? null }));
    Object.entries(info).forEach(([e, p]) => (map[e] = { email: e, name: p.name ?? map[e]?.name ?? e, age: p.age ?? map[e]?.age ?? null }));
    appts().forEach((a) => (map[a.email] ??= { email: a.email, name: a.patient, age: null }));
    return Object.values(map).sort((a, b) => a.name.localeCompare(b.name));
}
const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
function renderPatients() {
    const q = $("patSearch").value.trim().toLowerCase(), body = $("patBody"); body.textContent = "";
    const all = appts().filter((a) => a.status !== "Cancelled"), list = patients().filter((p) => p.name.toLowerCase().includes(q));
    if (!list.length) return body.append(el("tr", {}, el("td", { colSpan: 5 }, empty("No patients yet."))));
    list.forEach((p) => {
        const mine = all.filter((a) => a.email === p.email).sort(byDate);
        body.append(el("tr", {}, cell(p.name), cell(p.age ?? "—"), cell(mine[0] ? fdate(mine[0].date) : "—"), cell(mine.length),
            cell(el("button", { type: "button", className: "btn btn-ghost", textContent: "View profile", onclick: () => showProfile(p) }))));
    });
}
function showProfile(p) {
    const box = $("profile"), mine = appts().filter((a) => a.email === p.email).sort(byDate);
    const real = mine.filter((a) => a.status !== "Cancelled"), billed = mine.filter((a) => a.status === "Completed").reduce((s, a) => s + feeOf(a), 0);
    const age = el("input", { type: "number", min: 0, max: 120, value: p.age ?? "", ariaLabel: "Age" });
    const save = el("button", {
        type: "button", className: "btn btn-ghost", textContent: "Save age", onclick: () => {
            const info = read("dc_patients", {}); info[p.email] = { ...info[p.email], age: Number(age.value) || null };
            write("dc_patients", info); renderPatients(); showProfile({ ...p, age: Number(age.value) || null });
        }
    });
    const item = (k, ...v) => el("div", {}, el("dt", { textContent: k }), el("dd", {}, ...v));
    const rows = mine.slice().reverse().map((a) => el("tr", {}, cell(fdate(a.date) + ", " + a.time), cell(a.service), cell(a.dentist), cell(badge(a.status)),
        cell(a.status === "Completed" ? peso(feeOf(a)) : "—"), cell(a.notes || "—")));
    box.textContent = ""; box.hidden = false;
    box.append(el("h2", { textContent: p.name }),
        el("dl", { className: "pdl" }, item("Email", p.email), item("Age", age, save), item("First appointment", real[0] ? fdate(real[0].date) : "—"), item("Total billed", peso(billed))),
        el("h3", { textContent: "Appointments and treatment records" }),
        el("div", { className: "table-wrap" }, el("table", { className: "tbl" },
            el("thead", {}, el("tr", {}, ...["Date and time", "Treatment", "Dentist", "Status", "Fee", "Notes"].map((h) => el("th", { textContent: h })))),
            el("tbody", {}, ...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 6 }, empty("No appointments yet.")))])))));
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- Stock ---------- */
function adjust(id, d) {
    const s = stock(), i = s.find((x) => x.id === id);
    i.qty = Math.max(0, i.qty + d); write("dc_stock", s); renderStock();
}
function renderStock() {
    const body = $("stockBody"); body.textContent = "";
    if (!stock().length) return body.append(el("tr", {}, el("td", { colSpan: 6 }, empty("No items yet. Add one above."))));
    stock().forEach((i) => {
        const status = i.qty === 0 ? "Out of stock" : i.qty <= i.min ? "Low" : "In stock";
        const qty = el("div", { className: "qty" },
            el("button", { type: "button", textContent: "−", ariaLabel: "Reduce " + i.name, onclick: () => adjust(i.id, -1) }),
            el("strong", { textContent: i.qty }),
            el("button", { type: "button", textContent: "+", ariaLabel: "Add " + i.name, onclick: () => adjust(i.id, 1) }));
        body.append(el("tr", {}, cell(i.name), cell(i.unit), cell(qty), cell(i.min), cell(badge(status)),
            cell(el("button", {
                type: "button", className: "btn btn-ghost", textContent: "Remove", onclick: () => {
                    if (confirm("Remove " + i.name + " from stock?")) { write("dc_stock", stock().filter((x) => x.id !== i.id)); renderStock(); }
                }
            }))));
    });
}
$("stockForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("stName").value.trim();
    if (!name) return $("stName").focus();
    write("dc_stock", [...stock(), { id: Date.now(), name, unit: $("stUnit").value.trim() || "pcs", qty: Math.max(0, Number($("stQty").value) || 0), min: Math.max(0, Number($("stMin").value) || 0) }]);
    e.target.reset(); $("stQty").value = 0; $("stMin").value = 5; renderStock();
});

/* ---------- Sample data (for previewing the dashboard) ---------- */
function loadSample() {
    if (appts().some((a) => a.s)) return alert("Sample data is already loaded.");
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const people = [["Juan Dela Cruz", 34], ["Maria Lopez", 27], ["Pedro Ramos", 45], ["Ana Garcia", 19], ["Carlo Mendoza", 52], ["Liza Bautista", 31], ["Mark Villanueva", 23], ["Grace Aquino", 61], ["Joshua Tan", 15], ["Bea Navarro", 38]];
    const info = read("dc_patients", {});
    people.forEach(([n, a], i) => (info["patient" + i + "@sample.dentacare"] = { name: n, age: a, s: 1 }));
    write("dc_patients", info);
    const dentists = ["Dr. Maria Santos", "Dr. Paolo Reyes", "Dr. Angela Cruz"], times = ["9:00 AM", "10:00 AM", "11:00 AM", "1:00 PM", "2:00 PM", "3:00 PM", "4:00 PM"];
    const svc = Object.keys(PRICES), pool = [...svc, svc[0], svc[0], svc[1], svc[1], svc[3]];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const out = appts();
    for (let i = 0; i < 180; i++) {
        const d = new Date(today); d.setDate(d.getDate() + 8 - Math.floor(rnd() * 420));
        if (d.getDay() === 0) d.setDate(d.getDate() + 1);
        const j = Math.floor(rnd() * people.length), r = rnd(), service = pick(pool);
        const status = d >= today ? (r < 0.5 ? "Confirmed" : "Pending") : r < 0.82 ? "Completed" : r < 0.92 ? "No-show" : "Cancelled";
        out.push({ id: Date.now() + i, email: "patient" + j + "@sample.dentacare", patient: people[j][0], dentist: pick(dentists), service, date: iso(d), time: pick(times), notes: "", status, fee: status === "Completed" ? PRICES[service] : undefined, s: 1 });
    }
    write("dc_appts", out);
    write("dc_stock", [...stock(), ...[["Dental gloves", "box", 14, 10], ["Face masks", "box", 6, 10], ["Anesthetic carpules", "pcs", 40, 20], ["Composite resin", "syringe", 9, 5], ["Cotton rolls", "pack", 0, 8], ["Disposable bibs", "pack", 25, 15], ["Prophy paste", "jar", 12, 6], ["Whitening gel", "kit", 3, 4]].map(([name, unit, qty, min], i) => ({ id: Date.now() + 1000 + i, name, unit, qty, min, s: 1 }))]);
    write("dc_inquiries", [...read("dc_inquiries", []),
    { id: 1, s: 1, name: "Rosa Cabrera", email: "rosa@sample.dentacare", message: "Do you accept walk-ins on Saturdays?", date: new Date().toISOString(), status: "New" },
    { id: 2, s: 1, name: "Daniel Uy", email: "daniel@sample.dentacare", message: "How much is a teeth whitening session?", date: new Date(Date.now() - 864e5 * 3).toISOString(), status: "Replied" }]);
    show(current);
}
function clearSample() {
    write("dc_appts", appts().filter((a) => !a.s));
    write("dc_stock", stock().filter((i) => !i.s));
    write("dc_inquiries", read("dc_inquiries", []).filter((q) => !q.s));
    const info = read("dc_patients", {}); Object.keys(info).forEach((k) => info[k].s && delete info[k]); write("dc_patients", info);
    $("profile").hidden = true; show(current);
}

/* ---------- Navigation ---------- */
const renderers = { dashboard: renderDash, appointments: renderAppts, inquiries: renderInq, patients: renderPatients, stock: renderStock };
function show(v) {
    current = v;
    Object.keys(renderers).forEach((n) => ($("v-" + n).hidden = n !== v));
    document.querySelectorAll(".side button").forEach((b) => (b.dataset.view === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    renderers[v]();
    history.replaceState(null, "", "#" + v);
}
document.querySelectorAll(".side button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
document.querySelectorAll("#unitSeg button").forEach((b) => b.addEventListener("click", () => {
    unit = b.dataset.unit;
    document.querySelectorAll("#unitSeg button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    renderDash();
}));
$("apptFilter").addEventListener("change", renderAppts);
$("patSearch").addEventListener("input", renderPatients);
$("loadSample").addEventListener("click", loadSample);
$("clearSample").addEventListener("click", clearSample);
$("logout").addEventListener("click", () => { localStorage.removeItem("dc_user"); location.href = "index.html"; });
show(renderers[location.hash.slice(1)] ? location.hash.slice(1) : "dashboard");
