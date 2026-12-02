/* OJT DTR — app logic. Data lives in Supabase; this file only talks to it
   through the signed-in user's session, and Row Level Security on the
   database makes sure each user only ever sees their own rows. */

// Philippine holidays — Proclamation No. 1006 (2026) and No. 1427 (2027).
// Added to your account the first time you set it up. Eid'l Fitr / Eid'l Adha
// are announced separately; add them yourself when declared.
const PH_HOLIDAYS = [
  ["2026-12-08", "Immaculate Conception"],
  ["2026-12-24", "Christmas Eve"],
  ["2026-12-25", "Christmas Day"],
  ["2026-12-30", "Rizal Day"],
  ["2026-12-31", "Last Day of the Year"],
  ["2027-01-01", "New Year's Day"],
  ["2027-02-06", "Chinese New Year"],
  ["2027-03-25", "Maundy Thursday"],
  ["2027-03-26", "Good Friday"],
  ["2027-03-27", "Black Saturday"],
  ["2027-04-09", "Araw ng Kagitingan"],
  ["2027-05-01", "Labor Day"],
  ["2027-06-12", "Independence Day"],
  ["2027-08-21", "Ninoy Aquino Day"],
  ["2027-08-30", "National Heroes Day"],
  ["2027-11-01", "All Saints' Day"],
  ["2027-11-02", "All Souls' Day"],
  ["2027-11-30", "Bonifacio Day"],
  ["2027-12-08", "Immaculate Conception"],
  ["2027-12-24", "Christmas Eve"],
  ["2027-12-25", "Christmas Day"],
  ["2027-12-30", "Rizal Day"],
  ["2027-12-31", "Last Day of the Year"],
].map(([date, name]) => ({ date, name }));

/* ---------------- Supabase ---------------- */
const CFG = window.DTR_CONFIG || {};
const SB_KEY = CFG.supabaseKey || CFG.supabaseAnonKey;   // publishable key (older anon key also works)
const sb = (CFG.supabaseUrl && SB_KEY && window.supabase)
  ? window.supabase.createClient(CFG.supabaseUrl, SB_KEY)
  : null;

const ENTRY_COLS = "id,date,time_in,time_out,lunch,hours";

/* Usernames: Supabase accounts need an email, so a username like "juan" is
   stored as juan@ojtdtr.local behind the scenes. Nobody sees that address and
   no email is ever sent (keep "Confirm email" OFF in Supabase). Typing a full
   email (with @) still works, for accounts made in the Supabase dashboard. */
const USER_DOMAIN = CFG.usernameDomain || "ojtdtr.local";
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,28}[a-z0-9])$/;
const toLogin = s => { s = s.trim().toLowerCase(); return s.includes("@") ? s : `${s}@${USER_DOMAIN}`; };

/* ---------------- State ---------------- */
let user = null;          // signed-in Supabase user
let profile = null;       // { name, school, course, company, supervisor, start }
let entries = [];         // { id, date, timeIn, timeOut, lunch, hours }
let holidays = [];        // { id, date, name }
let required = 486, hpd = 8, dpw = 5, lunchPref = 1;
let justAdded = null;
let editing = null;       // the record currently being edited

/* ---------------- Helpers ---------------- */
const $ = id => document.getElementById(id);
const r1 = n => Math.round(n * 10) / 10;
const r2 = n => Math.round(n * 100) / 100;
const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const span = (a, b) => toMin(b) - toMin(a);
const fmt12 = t => { let [h, m] = t.split(":").map(Number); const a = h >= 12 ? "pm" : "am"; return `${h % 12 || 12}:${String(m).padStart(2, "0")}${a}`; };
const fmtDate = (d, o = { weekday: "short", month: "short", day: "numeric" }) => new Date(d + "T00:00").toLocaleDateString(undefined, o);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const total = () => r2(entries.reduce((s, e) => s + e.hours, 0));
const holidayOn = date => holidays.find(h => h.date === date);
const lunchOf = e => e.lunch ?? 0;
const timesHtml = e => `${fmt12(e.timeIn)} – ${fmt12(e.timeOut)}`;

const fromEntry = r => ({ id: r.id, date: r.date, timeIn: r.time_in.slice(0, 5), timeOut: r.time_out.slice(0, 5), lunch: Number(r.lunch), hours: Number(r.hours) });
const fromHoliday = r => ({ id: r.id, date: r.date, name: r.name });

function friendly(error) {
  const m = (error && (error.message || error.error_description)) || String(error);
  if (/Invalid login credentials/i.test(m)) return "Wrong username or password";
  if (/already registered|already exists/i.test(m)) return "That username is taken — try another";
  if (/Signups not allowed|signup.*disabled/i.test(m)) return "Creating accounts is turned off for this site";
  if (/Password should be at least|weak_password/i.test(m)) return "Password must be at least 6 characters";
  if (/invalid format|validate email|Unable to validate email|email_address_invalid|is invalid/i.test(m)) return "That username can't be used — try letters and numbers only";
  if (/rate limit|too many/i.test(m)) return "Too many tries — wait a few minutes and try again";
  if (/Email not confirmed/i.test(m)) return "Confirm your email first (check your inbox)";
  if (/lunch_shorter_than_day/.test(m)) return "Lunch is longer than the time worked";
  if (/time_out_after_in/.test(m)) return "Time out must be later than time in";
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Can't reach the server — check your internet";
  if (/JWT|session/i.test(m)) return "Your session expired — please sign in again";
  return m;
}

async function busy(btn, fn) {
  if (btn) { btn.disabled = true; btn.classList.add("loading"); }
  try { return await fn(); }
  catch (e) { toast(friendly(e)); return undefined; }
  finally { if (btn) { btn.disabled = false; btn.classList.remove("loading"); } }
}
const ok = ({ data, error }) => { if (error) throw error; return data; };

/* ---------------- Loading data ---------------- */
async function loadAll() {
  const [p, e, h] = await Promise.all([
    sb.from("profiles").select("*").maybeSingle(),
    sb.from("entries").select(ENTRY_COLS).order("date", { ascending: false }),
    sb.from("holidays").select("id,date,name").order("date"),
  ]);
  const prow = ok(p);
  entries = ok(e).map(fromEntry);
  holidays = ok(h).map(fromHoliday);
  if (prow) {
    profile = { name: prow.name, school: prow.school || "", course: prow.course || "", company: prow.company,
                supervisor: prow.supervisor || "", start: prow.start_date };
    required = Number(prow.required_hours); hpd = Number(prow.hours_per_day);
    dpw = Number(prow.days_per_week); lunchPref = Number(prow.lunch_default);
  } else profile = null;
  $("lunch").value = lunchPref;
}

function resetState() {
  user = null; profile = null; entries = []; holidays = []; editing = null;
  required = 486; hpd = 8; dpw = 5; lunchPref = 1;
}

/* Settings (required hours, estimate inputs, usual lunch) save quietly. */
let settingsTimer = null;
function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(async () => {
    if (!user || !profile) return;
    const { error } = await sb.from("profiles").update({
      required_hours: required, hours_per_day: hpd, days_per_week: dpw, lunch_default: lunchPref,
    }).eq("user_id", user.id);
    if (error) toast(friendly(error));
  }, 600);
}

/* ---------------- Navigation ---------------- */
function replay(el) { el.classList.remove("reveal"); void el.offsetWidth; el.classList.add("reveal"); }

function openApp() {
  if (!sb) return show("noConfig");
  if (!user) return show("login");
  if (!profile) { fillSetup(); return show("setup"); }
  show("dtr");
}

function show(view) {
  ["intro", "login", "setup", "dtr", "noConfig"].forEach(v => $(v).classList.toggle("hidden", v !== view));
  const inner = $(view).querySelector(".setup-inner, .intro-inner");
  if (inner && inner.classList.contains("reveal")) replay(inner);
  if (view === "login") setTimeout(() => $("lEmail").focus(), 50);
  if (view === "dtr") {
    document.querySelectorAll("#dtr .reveal").forEach(replay);
    $("progress").style.width = "0";
    requestAnimationFrame(() => setTimeout(() => { render(); countUp($("rendered"), total()); }, 60));
  }
  if (view === "intro") renderIntro();
  window.scrollTo(0, 0);
}

let countId = 0;
function countUp(el, to) {
  const id = ++countId, dur = 900, t0 = performance.now();
  const step = now => {
    if (id !== countId) return;
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = r1(to * e);
    if (p < 1) requestAnimationFrame(step); else el.textContent = to;
  };
  requestAnimationFrame(step);
}

function toast(msg) {
  const t = $("toast"); t.textContent = msg;
  t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
}

/* ---------------- Sign in / create account ---------------- */
let authMode = "signin";   // or "signup"

function setAuthMode(mode) {
  authMode = mode;
  const up = mode === "signup";
  $("loginTitle").textContent = up ? "Create account" : "Sign in";
  $("loginSub").textContent = up
    ? "Pick a username and password — no email needed. Just remember them."
    : "Your records are saved to your account, so you can open them on any device.";
  $("lPass2Wrap").classList.toggle("hidden", !up);
  $("lPass2").required = up;
  $("lPass").autocomplete = up ? "new-password" : "current-password";
  if (up) $("lPass").setAttribute("minlength", "6"); else $("lPass").removeAttribute("minlength");
  $("loginBtn").innerHTML = up ? "Create account <span>→</span>" : "Sign in <span>→</span>";
  $("authSwitch").innerHTML = up
    ? `Already have an account? <a onclick="setAuthMode('signin')">Sign in</a>`
    : `No account yet? <a onclick="setAuthMode('signup')">Create one</a>`;
  $("loginErr").textContent = "";
  $("lPass").value = ""; $("lPass2").value = "";
  hidePasswords();
}

["lEmail", "lPass", "lPass2"].forEach(id => $(id).addEventListener("input", () => $("loginErr").textContent = ""));

/* Show / hide password (eye button inside each password box) */
function setPwVisible(btn, show) {
  const input = btn.parentElement.querySelector("input");
  input.type = show ? "text" : "password";
  btn.setAttribute("aria-pressed", String(show));
  btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
}
document.querySelectorAll(".pw-toggle").forEach(btn => {
  btn.addEventListener("mousedown", e => e.preventDefault());   // keep the keyboard open on phones
  btn.addEventListener("click", () => {
    const input = btn.parentElement.querySelector("input");
    setPwVisible(btn, input.type === "password");
    input.focus({ preventScroll: true });
    const n = input.value.length; try { input.setSelectionRange(n, n); } catch {}
  });
});
const hidePasswords = () => document.querySelectorAll(".pw-toggle").forEach(b => setPwVisible(b, false));

async function afterSignIn(u) {
  user = u;
  await loadAll();
  $("lPass").value = ""; $("lPass2").value = ""; hidePasswords();
  if (profile) show("dtr"); else { fillSetup(); show("setup"); }
}

$("loginForm").addEventListener("submit", ev => {
  ev.preventDefault();
  $("loginErr").textContent = "";
  const raw = $("lEmail").value.trim(), password = $("lPass").value;
  const email = toLogin(raw);

  if (authMode === "signup") {
    const uname = raw.toLowerCase();
    if (!uname.includes("@") && !USERNAME_RE.test(uname)) {
      $("loginErr").textContent = uname.length < 3 || uname.length > 30
        ? "Username must be 3–30 characters"
        : "Use letters, numbers, dots, dashes or underscores — no spaces";
      return;
    }
    if (password.length < 6) { $("loginErr").textContent = "Password must be at least 6 characters"; return; }
    if (password !== $("lPass2").value) { $("loginErr").textContent = "Passwords don't match"; return; }
    busy($("loginBtn"), async () => {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) { $("loginErr").textContent = friendly(error); return; }
      // Supabase hides "already registered" behind an empty identities list when confirmation is on.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        $("loginErr").textContent = "That username is taken — try another"; return;
      }
      if (!data.session) {
        $("loginErr").textContent = "Account created, but this site still needs email confirmation turned off in Supabase (see README).";
        return;
      }
      toast("Account created ✓");
      await afterSignIn(data.user);
    });
    return;
  }

  busy($("loginBtn"), async () => {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) { $("loginErr").textContent = friendly(error); return; }
    await afterSignIn(data.user);
  });
});

async function signOut() {
  if (editing) cancelEdit();
  await sb.auth.signOut();
  resetState();
  setAuthMode("signin");
  show("intro");
  toast("Signed out");
}

/* ---------------- Setup ---------------- */
function fillSetup() {
  const p = profile || {};
  $("pName").value = p.name || ""; $("pSchool").value = p.school || ""; $("pCourse").value = p.course || "";
  $("pCompany").value = p.company || ""; $("pSup").value = p.supervisor || "";
  $("pStart").value = p.start || iso(new Date());
  $("pReq").value = required; $("pHpd").value = hpd; $("pDpw").value = dpw;
  $("setupCancel").classList.toggle("hidden", !profile);
  $("setupStep").textContent = profile ? "Your details" : "Step 1 · Your details";
  $("setupTitle").textContent = profile ? "Edit your OJT details" : "Set up your OJT";
  $("setupSave").innerHTML = profile ? "Save" : "Continue <span>→</span>";
}
function editSetup() { fillSetup(); show("setup"); }

$("setupForm").addEventListener("submit", ev => {
  ev.preventDefault();
  busy($("setupSave"), async () => {
    const first = !profile;
    const req = parseFloat($("pReq").value) || required;
    const h = Math.min(24, Math.max(0.5, parseFloat($("pHpd").value) || 8));
    const d = Math.min(7, Math.max(1, parseInt($("pDpw").value) || 5));
    const row = ok(await sb.from("profiles").upsert({
      user_id: user.id,
      name: $("pName").value.trim(), school: $("pSchool").value.trim() || null, course: $("pCourse").value.trim() || null,
      company: $("pCompany").value.trim(), supervisor: $("pSup").value.trim() || null, start_date: $("pStart").value,
      required_hours: req, hours_per_day: h, days_per_week: d, lunch_default: lunchPref,
    }, { onConflict: "user_id" }).select().single());

    profile = { name: row.name, school: row.school || "", course: row.course || "", company: row.company,
                supervisor: row.supervisor || "", start: row.start_date };
    required = Number(row.required_hours); hpd = Number(row.hours_per_day); dpw = Number(row.days_per_week);

    // First setup: add the Philippine holidays to this account.
    if (first && holidays.length === 0) {
      const added = ok(await sb.from("holidays").insert(PH_HOLIDAYS).select("id,date,name"));
      holidays = added.map(fromHoliday);
    }
    show("dtr");
    toast(first ? "You're all set ✓" : "Details saved ✓");
  });
});

/* ---------------- Rendering ---------------- */
function renderIntro() {
  const signedIn = !!(user && profile);
  $("introHello").textContent = signedIn ? [profile.name, profile.company].filter(Boolean).join(" · ") : "OJT Tracker";
  $("introDate").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("introMini").style.visibility = signedIn ? "visible" : "hidden";
  if (!signedIn) return;
  const t = total(), p = Math.min(100, t / required * 100);
  $("introTxt").textContent = `${t} of ${required} hours · ${Math.floor(p)}%`;
  $("introFill").style.width = "0";
  setTimeout(() => $("introFill").style.width = p + "%", 200);
}

function render() {
  const t = total(), left = Math.max(0, r2(required - t)), p = Math.min(100, t / required * 100);

  if (profile) {
    $("pTitle").textContent = profile.name;
    const startTxt = profile.start ? "Started " + fmtDate(profile.start, { month: "short", day: "numeric", year: "numeric" }) : "";
    const sub = [profile.company, [profile.course, profile.school].filter(Boolean).join(", "),
                 profile.supervisor && "Supervisor: " + profile.supervisor, startTxt].filter(Boolean);
    $("pSub").innerHTML = sub.map(x => `<span>${esc(x)}</span>`).join("");
  }

  // Progress
  countId++; $("rendered").textContent = t;
  $("required").value = required;
  $("progress").style.width = p + "%";
  $("pct").textContent = Math.floor(p) + "%";
  $("remaining").textContent = left + "h";

  // This week (Mon–Sun)
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const monIso = iso(mon), todayIso = iso(now);
  $("week").textContent = r2(entries.filter(e => e.date >= monIso && e.date <= todayIso).reduce((s, e) => s + e.hours, 0)) + "h";

  // Entries
  entries.sort((a, b) => b.date.localeCompare(a.date));
  $("days").textContent = entries.length + (entries.length === 1 ? " day" : " days");
  $("rows").innerHTML = entries.length ? entries.map((e, i) => {
    const h = holidayOn(e.date);
    const cls = e === editing ? "editing" : e === justAdded ? "new" : "";
    return `<tr${cls ? ` class="${cls}"` : ""}>
      <td>${fmtDate(e.date)}${h ? ` <span class="tag">${esc(h.name)}</span>` : ""}<span class="when num">${timesHtml(e)}</span></td>
      <td class="muted num">${timesHtml(e)}</td>
      <td class="r num"><span class="hrs">${e.hours}h</span></td>
      <td class="acts"><button class="ghost del edit" title="Edit" onclick="editEntry(${i})">✎</button><button class="ghost del" title="Delete" onclick="delEntry(${i})">✕</button></td>
    </tr>`;
  }).join("") : `<tr><td class="empty" colspan="4">No records yet — your first day goes here.</td></tr>`;
  justAdded = null;

  // Holidays
  holidays.sort((a, b) => a.date.localeCompare(b.date));
  $("holCount").textContent = holidays.length;
  $("holRows").innerHTML = holidays.length ? holidays.map((h, i) => `<tr${h.date < todayIso ? ' class="past"' : ""}>
      <td class="num" style="width:96px">${fmtDate(h.date, { month: "short", day: "numeric", year: "2-digit" })}</td>
      <td>${esc(h.name)}</td>
      <td><button class="ghost del" title="Remove" onclick="delHol(${i})">✕</button></td>
    </tr>`).join("") : `<tr><td class="empty">No holidays.</td></tr>`;

  const next = holidays.find(h => h.date >= todayIso);
  if (next) {
    const days = Math.round((new Date(next.date + "T00:00") - now) / 86400000);
    $("nextHol").innerHTML = `Next: <b>${esc(next.name)}</b> <span class="muted">· ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}</span>`;
  } else $("nextHol").textContent = "";

  renderEstimate(left);
}

function renderEstimate(left) {
  $("hpd").value = hpd;
  $("dpw").value = dpw;

  const days = Math.ceil(left / hpd);
  $("estDays").textContent = days;

  if (left <= 0) {
    $("estWeeks").textContent = 0; $("estMonths").textContent = 0;
    $("estFinish").innerHTML = `<b>🎉 Completed!</b><em>All required hours are in.</em>`;
    return;
  }

  // Walk forward from tomorrow (or your start date), counting only work days that aren't holidays.
  const hol = new Set(holidays.map(h => h.date));
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (profile && profile.start) {
    const s0 = new Date(profile.start + "T00:00"); s0.setDate(s0.getDate() - 1);
    if (s0 > start) start.setTime(s0.getTime());
  }
  const d = new Date(start);
  let count = 0, skipped = 0;
  while (count < days) {
    d.setDate(d.getDate() + 1);
    const wd = (d.getDay() + 6) % 7; // Mon=0 … Sun=6
    if (wd >= dpw) continue;
    if (hol.has(iso(d))) { skipped++; continue; }
    count++;
  }

  const calDays = Math.round((d - start) / 86400000);
  const years = calDays / 365.25;
  $("estWeeks").textContent = r1(calDays / 7);
  $("estMonths").textContent = r1(calDays / 30.44);

  const yrs = years >= 1 ? ` · about ${r1(years)} yr${years >= 1.5 ? "s" : ""}` : "";
  $("estFinish").innerHTML = `<span class="muted">You'll finish around</span>
    <b>${d.toLocaleDateString(undefined, { weekday: "short", month: "long", day: "numeric", year: "numeric" })}</b>
    <em>${skipped ? `${skipped} holiday${skipped > 1 ? "s" : ""} skipped` : "No holidays in this range"}${yrs}</em>`;
}

/* ---------------- Records ---------------- */
function clearTimes() { $("timeIn").value = ""; $("timeOut").value = ""; }

function editEntry(i) {
  editing = entries[i];
  $("date").value = editing.date;
  $("timeIn").value = editing.timeIn; $("timeOut").value = editing.timeOut; $("lunch").value = lunchOf(editing);
  $("logLabel").textContent = "Edit record · " + fmtDate(editing.date);
  $("logBtn").textContent = "Save";
  $("cancelBtn").classList.remove("hidden");
  $("logCard").classList.add("editing");
  render();
  $("logCard").scrollIntoView({ behavior: "smooth", block: "center" });
  $("timeIn").focus();
}

function cancelEdit() {
  editing = null;
  $("logLabel").textContent = "Log a day";
  $("logBtn").textContent = "Add";
  $("cancelBtn").classList.add("hidden");
  $("logCard").classList.remove("editing");
  $("date").value = iso(new Date()); clearTimes(); $("lunch").value = lunchPref;
  render();
}

function delEntry(i) {
  const e = entries[i];
  if (!confirm("Delete this record?")) return;
  busy(null, async () => {
    ok(await sb.from("entries").delete().eq("id", e.id));
    if (e === editing) cancelEdit();
    entries = entries.filter(x => x !== e);
    render(); toast("Record deleted");
  });
}

$("lunch").addEventListener("change", e => {
  const v = parseFloat(e.target.value);
  if (!editing && v >= 0) { lunchPref = v; saveSettings(); }
});

$("entryForm").addEventListener("submit", ev => {
  ev.preventDefault();
  const date = $("date").value, timeIn = $("timeIn").value, timeOut = $("timeOut").value;
  if (span(timeIn, timeOut) <= 0) { toast("Time out must be later than time in"); return; }
  const lunch = Math.max(0, parseFloat($("lunch").value) || 0);
  if (span(timeIn, timeOut) / 60 - lunch <= 0) { toast("Lunch is longer than the time worked"); return; }
  const row = { date, time_in: timeIn, time_out: timeOut, lunch };

  busy($("logBtn"), async () => {
    if (editing) {
      const saved = fromEntry(ok(await sb.from("entries").update(row).eq("id", editing.id).select(ENTRY_COLS).single()));
      const i = entries.indexOf(editing);
      entries[i] = saved; justAdded = saved;
      cancelEdit();
      toast("Record updated ✓");
      return;
    }
    const saved = fromEntry(ok(await sb.from("entries").insert(row).select(ENTRY_COLS).single()));
    entries.push(saved); justAdded = saved;
    render();
    toast(`+${saved.hours}h logged ✓`);
    clearTimes();
  });
});

/* ---------------- Holidays ---------------- */
$("holForm").addEventListener("submit", ev => {
  ev.preventDefault();
  const btn = $("holForm").querySelector("button");
  busy(btn, async () => {
    const saved = ok(await sb.from("holidays").insert({ date: $("holDate").value, name: $("holName").value.trim() }).select("id,date,name").single());
    holidays.push(fromHoliday(saved));
    render(); toast("Holiday added");
    $("holDate").value = ""; $("holName").value = "";
  });
});

function delHol(i) {
  const h = holidays[i];
  busy(null, async () => {
    ok(await sb.from("holidays").delete().eq("id", h.id));
    holidays = holidays.filter(x => x !== h);
    render();
  });
}

/* ---------------- Settings inputs ---------------- */
$("required").addEventListener("change", e => { const v = parseFloat(e.target.value); if (v > 0) { required = v; saveSettings(); } render(); });
$("hpd").addEventListener("input", e => { const v = parseFloat(e.target.value); if (v > 0 && v <= 24) { hpd = v; saveSettings(); renderEstimate(Math.max(0, required - total())); } });
$("dpw").addEventListener("input", e => { const v = parseInt(e.target.value); if (v >= 1 && v <= 7) { dpw = v; saveSettings(); renderEstimate(Math.max(0, required - total())); } });

/* ---------------- Print / PDF ---------------- */
/* Everything the printout and the PDF show — one place, so they always match. */
function sheetData() {
  const p = profile || {};
  const list = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const t = total();
  return {
    p, t, left: Math.max(0, r2(required - t)), days: list.length,
    start: p.start ? fmtDate(p.start, { month: "long", day: "numeric", year: "numeric" }) : "",
    printed: new Date().toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }),
    rows: list.map((e, i) => [String(i + 1),
      fmtDate(e.date, { month: "short", day: "numeric", year: "numeric" }),
      fmtDate(e.date, { weekday: "short" }),
      fmt12(e.timeIn).toUpperCase(), fmt12(e.timeOut).toUpperCase(), String(e.hours)]),
    info: [["Name", p.name], ["Company / Office", p.company], ["School", p.school], ["Supervisor", p.supervisor],
           ["Course", p.course], ["Start date", p.start ? fmtDate(p.start, { month: "long", day: "numeric", year: "numeric" }) : ""],
           ["Required hours", String(required)]].filter(([, v]) => v),
  };
}

/* ----- the choice sheet ----- */
function openPrintChoice() {
  if (!entries.length) { toast("No records to print yet"); return; }
  $("pcSub").textContent = `Your DTR · ${entries.length} day${entries.length === 1 ? "" : "s"} · ${total()} hours`;
  $("printChoice").classList.remove("hidden");
  $("pcPrint").focus();
}
function closePrintChoice() { $("printChoice").classList.add("hidden"); }
$("printChoice").addEventListener("click", e => { if (e.target.id === "printChoice") closePrintChoice(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("printChoice").classList.contains("hidden")) closePrintChoice(); });

function choosePrint() { closePrintChoice(); setTimeout(printDTR, 50); }
function chooseDownload() { busy($("pcPdf"), async () => { await downloadPDF(); closePrintChoice(); }); }

/* ----- Print ----- */
function printDTR() {
  const d = sheetData();
  const cells = r => `<tr>${r.map((c, i) => `<td${i === 1 ? ' class="l"' : ""}>${esc(c)}</td>`).join("")}</tr>`;
  $("printSheet").innerHTML = `
    <h1>DAILY TIME RECORD</h1>
    <div class="sub">On-the-Job Training</div>
    <div class="info">${d.info.map(([k, v]) => `<div><b>${k}:</b> ${esc(v)}</div>`).join("")}</div>
    <table>
      <thead><tr><th>#</th><th>Date</th><th>Day</th><th>Time In</th><th>Time Out</th><th>Hours</th></tr></thead>
      <tbody>${d.rows.map(cells).join("")}</tbody>
      <tfoot><tr><td colspan="5" style="text-align:right">Total hours rendered</td><td>${d.t}</td></tr></tfoot>
    </table>
    <div class="totals"><span>Days: <b>${d.days}</b></span><span>Required: <b>${required}</b></span><span>Remaining: <b>${d.left}</b></span></div>
    <div class="sign">
      <div>${esc(d.p.name || "")}<small>Trainee</small></div>
      <div>${esc(d.p.supervisor || "")}<small>Supervisor</small></div>
    </div>
    <div class="foot">Printed ${d.printed}</div>`;
  window.print();
}

/* ----- Download PDF (jsPDF, loaded only when needed) ----- */
const PDF_LIBS = [
  "https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js",
  "https://cdn.jsdelivr.net/npm/jspdf-autotable@5.0.9/dist/jspdf.plugin.autotable.min.js",
];
const loaded = {};
const loadScript = src => loaded[src] || (loaded[src] = new Promise((res, rej) => {
  const s = document.createElement("script"); s.src = src; s.onload = res;
  s.onerror = () => { delete loaded[src]; rej(new Error("Couldn't load the PDF tool — check your internet")); };
  document.head.appendChild(s);
}));

async function downloadPDF() {
  for (const src of PDF_LIBS) await loadScript(src);
  const { jsPDF } = window.jspdf;
  const autoTable = window.autoTable || ((doc, opts) => doc.autoTable(opts));
  const d = sheetData();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 14;

  doc.setFont("helvetica", "bold"); doc.setFontSize(16);
  doc.text("DAILY TIME RECORD", W / 2, 20, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  doc.text("On-the-Job Training", W / 2, 26, { align: "center" });

  // Details in two columns
  let y = 36;
  d.info.forEach(([k, v], i) => {
    const x = i % 2 ? W / 2 + 4 : M, row = y + Math.floor(i / 2) * 5.5;
    doc.setFont("helvetica", "bold"); doc.text(k + ":", x, row);
    doc.setFont("helvetica", "normal"); doc.text(String(v), x + 33, row, { maxWidth: W / 2 - 40 });
  });
  y += Math.ceil(d.info.length / 2) * 5.5 + 2;

  autoTable(doc, {
    startY: y,
    head: [["#", "Date", "Day", "Time In", "Time Out", "Hours"]],
    body: d.rows,
    foot: [[{ content: "Total hours rendered", colSpan: 5, styles: { halign: "right" } }, String(d.t)]],
    theme: "grid",
    margin: { left: M, right: M },
    styles: { font: "helvetica", fontSize: 10, halign: "center", textColor: 0, lineColor: 0, lineWidth: 0.2, cellPadding: 1.6 },
    headStyles: { fillColor: [238, 238, 238], textColor: 0, fontStyle: "bold" },
    footStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 10 }, 1: { halign: "left" } },
    showFoot: "lastPage",
  });

  y = doc.lastAutoTable.finalY + 8;
  if (y + 40 > H - M) { doc.addPage(); y = M + 6; }
  doc.setFontSize(10);
  const pair = (label, val, x, align) => {
    const txt = `${label}: ${val}`;
    doc.setFont("helvetica", "normal"); doc.text(txt, x, y, { align });
  };
  pair("Days", d.days, M, "left");
  pair("Required", required, W / 2, "center");
  pair("Remaining", d.left, W - M, "right");

  // Signature lines
  y += 28;
  const colW = (W - 2 * M - 24) / 2;
  [[M, d.p.name, "Trainee"], [M + colW + 24, d.p.supervisor, "Supervisor"]].forEach(([x, name, role]) => {
    if (name) doc.text(String(name), x + colW / 2, y - 1.5, { align: "center" });
    doc.setLineWidth(0.3); doc.line(x, y, x + colW, y);
    doc.setFontSize(9); doc.setTextColor(70); doc.text(role, x + colW / 2, y + 4.5, { align: "center" });
    doc.setFontSize(10); doc.setTextColor(0);
  });

  doc.setFontSize(8); doc.setTextColor(90);
  doc.text(`Printed ${d.printed}`, W - M, H - 10, { align: "right" });

  const slug = (d.p.name || "dtr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  doc.save(`DTR-${slug}-${iso(new Date())}.pdf`);
  toast("PDF downloaded ✓");
}

/* ---------------- Start ---------------- */
$("date").value = iso(new Date());
$("lunch").value = lunchPref;
setAuthMode("signin");
renderIntro();

(async () => {
  if (!sb) return;
  const btn = $("openBtn");
  btn.disabled = true;
  try {
    const { data } = await sb.auth.getSession();
    if (data.session) { user = data.session.user; await loadAll(); }
  } catch (e) { toast(friendly(e)); }
  finally { btn.disabled = false; renderIntro(); }

  sb.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" && user) { resetState(); show("intro"); }
    if (session) user = session.user;
  });
})();
