const $ = (id) => document.getElementById(id);
const ADMIN = { email: "admin@dentacare.com", pw: "admin1234" };
const emailOk = (v) => /\S+@\S+\.\S+/.test(v);

async function hash(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function startSession(u) {
    write("dc_user", { name: u.name, email: u.email, role: u.role || "patient" });
    location.href = u.role === "admin" ? "admin.html" : "appointment.html"; // flowchart: account -> Book an appointment page
}

if ($("googleBtn")) $("googleBtn").addEventListener("click", () => startSession({ name: "Google User", email: "google.user@example.com" }));

if ($("signupForm")) $("signupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("name").value.trim(), email = $("email").value.trim().toLowerCase(), pw = $("password").value;
    if (!name) return ($("msg").textContent = "Please enter your name.");
    if (!emailOk(email)) return ($("msg").textContent = "Please enter a valid email address.");
    if (pw.length < 8) return ($("msg").textContent = "Password must be at least 8 characters.");
    const users = read("dc_users", []);
    if (users.some((u) => u.email === email)) return ($("msg").textContent = "That email already has an account. Try logging in.");
    users.push({ name, email, age: Number($("age").value) || null, pw: await hash(pw) });
    write("dc_users", users);
    startSession({ name, email });
});

if ($("loginForm")) $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("email").value.trim().toLowerCase(), raw = $("password").value, pw = await hash(raw);
    if (email === ADMIN.email && raw === ADMIN.pw) return startSession({ name: "Admin", email, role: "admin" });
    const u = read("dc_users", []).find((x) => x.email === email && x.pw === pw);
    if (!u) return ($("msg").textContent = "Email or password is incorrect.");
    startSession(u);
});

const DENTISTS = { d1: "Dr. Maria Santos", d2: "Dr. Paolo Reyes", d3: "Dr. Angela Cruz" };
const fmtDate = (d) => new Date(d + "T00:00").toLocaleDateString("en-PH", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
function fill(dl, rows) {
    dl.textContent = "";
    rows.forEach(([k, v]) => {
        const dt = document.createElement("dt"), dd = document.createElement("dd");
        dt.textContent = k; dd.textContent = v; dl.append(dt, dd);
    });
}

if ($("bookForm")) {
    const form = $("bookForm"), msg = $("bookMsg"), alts = $("alts");
    const TIMES = [...$("time").options].map((o) => o.value);
    if (!user) {
        $("gate").hidden = false; // "Does the user have an account?"
    } else {
        $("bookingArea").hidden = false;
        const t = new Date(); t.setMinutes(t.getMinutes() - t.getTimezoneOffset());
        $("date").min = t.toISOString().slice(0, 10);
        const pre = new URLSearchParams(location.search).get("dentist");
        if (DENTISTS[pre]) $("dentist").value = pre;
        let draft = null;

        const taken = (name, date, time) => read("dc_appts", []).some((a) => a.dentist === name && a.date === date && a.time === time && a.status !== "Cancelled");

        const showList = () => {
            const list = $("myAppts"); list.textContent = "";
            const mine = read("dc_appts", []).filter((a) => a.email === user.email)
                .sort((a, b) => (a.date + TIMES.indexOf(a.time)).localeCompare(b.date + TIMES.indexOf(b.time)));
            if (!mine.length) { const li = document.createElement("li"); li.textContent = "No appointments yet."; list.append(li); }
            mine.forEach((a) => {
                const li = document.createElement("li"), b = document.createElement("span");
                b.className = "badge"; b.textContent = a.status;
                li.append(fmtDate(a.date) + ", " + a.time + " with " + a.dentist + " for " + a.service + " ", b);
                list.append(li);
            });
        };
        showList();

        form.addEventListener("submit", (e) => {
            e.preventDefault(); msg.textContent = ""; alts.textContent = "";
            const k = $("dentist").value;
            const d = { dentist: DENTISTS[k], service: $("service").value, date: $("date").value, time: $("time").value, notes: $("notes").value.trim() };
            if (!d.date) return (msg.textContent = "Please choose a date.");
            if (d.date < $("date").min) return (msg.textContent = "Please choose today or a later date.");
            if (new Date(d.date + "T00:00").getDay() === 0) return (msg.textContent = "The clinic is closed on Sundays. Please pick another day.");

            if (taken(d.dentist, d.date, d.time)) { // "Is the dentist available?" -> No -> refer to another dentist
                msg.textContent = d.dentist + " is not available at that time.";
                const free = Object.entries(DENTISTS).filter(([key, n]) => key !== k && !taken(n, d.date, d.time));
                if (!free.length) return (msg.textContent += " Please choose another time.");
                msg.textContent += " You can book with another dentist:";
                free.forEach(([key, n]) => {
                    const b = document.createElement("button");
                    b.type = "button"; b.className = "btn btn-ghost"; b.textContent = "Book with " + n;
                    b.addEventListener("click", () => { $("dentist").value = key; form.requestSubmit(); });
                    alts.append(b);
                });
                return;
            }
            draft = d;
            fill($("summary"), [["Dentist", d.dentist], ["Service", d.service], ["Date", fmtDate(d.date)], ["Time", d.time], ["Notes", d.notes || "None"]]);
            form.hidden = true; $("review").hidden = false;
        });

        $("editBtn").addEventListener("click", () => { $("review").hidden = true; form.hidden = false; });

        $("confirmBtn").addEventListener("click", () => {
            const all = read("dc_appts", []);
            all.push({ id: Date.now(), email: user.email, patient: user.name, ...draft, status: "Pending" });
            write("dc_appts", all);
            fill($("doneSummary"), [["Dentist", draft.dentist], ["Service", draft.service], ["Date", fmtDate(draft.date)], ["Time", draft.time]]);
            $("review").hidden = true; $("done").hidden = false;
            showList();
        });
    }
}

if ($("inquiryForm")) {
    if (user) { $("inqName").value = user.name; $("inqEmail").value = user.email; }
    $("inquiryForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const name = $("inqName").value.trim(), email = $("inqEmail").value.trim(), message = $("inqText").value.trim();
        const out = $("inqMsg"); out.className = "form-msg";
        if (!name || !emailOk(email) || !message) return (out.textContent = "Please enter your name, a valid email and a message.");
        const all = read("dc_inquiries", []);
        all.push({ id: Date.now(), name, email, message, date: new Date().toISOString(), status: "New" });
        write("dc_inquiries", all);
        $("inqText").value = "";
        out.className = "form-msg ok"; out.textContent = "Thank you. We received your inquiry and will reply by email.";
    });
}

