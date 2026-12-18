import { useEffect, useReducer, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { loadJob } from "../sync";
import { spokenCommand, spokenNumber, spokenOption, spokenYesNo } from "../voice";

/*
 * Guided voice entry: one tap on the microphone, then the app works down the screen asking every box in turn. The words
 * come from the browser's own speech recognition. Where the browser can do that on the device it must; otherwise the
 * sound goes to the browser maker's service, so the person is asked first, and secure sites never use it.
 */

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface Recognition extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
interface RecognitionClass { new(): Recognition; available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> }
const speech = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
const Recogniser = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
const LANG = "en-GB", CONSENT = "surveypad_voice_online";

type Box = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
interface Question { kind: "tick" | "select" | "notes" | "number" | "text"; key: string; label: string; group: string; section: unknown; el: Box }
interface Asked { key: string; room: number; step: number }
interface Guide { asked: Set<string>; current: string | null; said: string; history: Asked[] }

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const steps = () => [...document.querySelectorAll<HTMLButtonElement>("#editor .steppill")];
const stepNow = () => steps().findIndex((b) => b.getAttribute("aria-current") === "step");
const roomButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".roomitem")];
const roomNow = () => roomButtons().findIndex((b) => b.getAttribute("aria-current") === "true");
const onSurvey = () => /^\/jobs\/[^/]+\/survey/.test(location.pathname) && stepNow() >= 0;

function sectionOf(el: Element): unknown {
  const named = el.closest<HTMLElement>("[data-dictsec]");
  if (named) return named.dataset.dictsec;
  const field = el.closest(".field");
  return el.closest(".vsec, .ph, .form") ?? (field && field.querySelectorAll("input[type=checkbox]").length > 1 ? field : null);
}

/** Every question on the screen, in page order, filled in or not. */
function questions(): Question[] {
  const main = onSurvey() ? document.querySelector("#editor") : document.querySelector("#main");
  if (!main) return [];
  const where = `${location.pathname}|${onSurvey() ? `${roomNow()}|${stepNow()}` : ""}`, seen = new Map<string, number>(), out: Question[] = [];
  const key = (label: string) => {
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return `${where}|${label}|${n}`;
  };
  let section: unknown = "top";
  for (const el of main.querySelectorAll<Box>("input, textarea, select")) {
    if (!el.getClientRects().length || el.matches(":disabled") || el.closest(".noyn, [data-novoice]")) continue;
    section = sectionOf(el) ?? section;
    if (el instanceof HTMLInputElement && el.type === "checkbox") {
      const pick = el.closest<HTMLElement>("[data-dictq]"), span = el.closest(".field")?.querySelector(":scope > span");
      const label = clean(el.closest("label")?.textContent).replace(/\s*\(.*$/, "") || clean(el.getAttribute("aria-label"));
      const group = pick?.dataset.dictq ?? clean(span?.textContent);
      out.push({ kind: "tick", key: key(`${group}: ${label}`), label, group, section, el });
      continue;
    }
    if (!(el instanceof HTMLSelectElement) && el.readOnly) continue;
    if (el instanceof HTMLInputElement && !["text", "email", "tel", "number", "url", "search"].includes(el.type)) continue;
    const label = (clean(el.getAttribute("aria-label")) || clean(el.closest("label")?.querySelector(":scope > span")?.textContent) || clean(el.getAttribute("placeholder")) || "this box").slice(0, 70);
    const number = el instanceof HTMLInputElement && (el.type === "number" || ["decimal", "numeric"].includes(el.inputMode));
    out.push({ kind: el instanceof HTMLSelectElement ? "select" : el instanceof HTMLTextAreaElement ? "notes" : number ? "number" : "text", key: key(label), label, group: "", section, el });
  }
  return out;
}

function valueOf(q: Question): string {
  if (q.el instanceof HTMLSelectElement) return q.el.value ? clean(q.el.selectedOptions[0]?.textContent) : "";
  if (q.kind === "tick") return (q.el as HTMLInputElement).checked ? "Yes" : "No";
  const v = q.el.value.trim();
  return v.length > 60 ? `${v.slice(0, 57)}…` : v;
}
/** React only hears of a value written through the browser's own setter. */
function write(el: Box, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
/** Boxes that save when they are left must save after a spoken answer too. */
const leave = (el: Element) => el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
const prompt = (q: Question) => (q.kind === "tick" ? `${q.group ? `${q.group}: ` : ""}${q.label} (Yes / No)` : `${q.label.replace(/[:?]$/, "")}?`);
function hint(q: Question) {
  const now = valueOf(q), cur = now ? `Currently: ${now}. ` : "";
  if (q.kind === "tick") return `${cur}Say "yes" or "no", or "next" to keep it.`;
  if (q.kind === "select") return cur + (now ? 'Say another, or "next" to keep it.' : "Say one of:");
  if (q.kind === "notes") return now ? `${cur}Speak to add to it, or say "next".` : 'Speak your notes, then say "next".';
  if (now) return `${cur}Say a new ${q.kind === "number" ? "number" : "entry"}, or "next" to keep it.`;
  return q.kind === "number" ? "Say a number." : "";
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FAILED: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this page. Allow it in the browser's site settings, or use the keyboard.",
  "service-not-allowed": "Voice entry isn't available here. Use the keyboard's own microphone instead.",
  "audio-capture": "No microphone was found.",
  network: "The speech service can't be reached. Voice entry needs a connection on this device.",
  "language-not-supported": "This browser has no English speech recognition on this device.",
};

export default function Dictation() {
  const path = useLocation().pathname, jobId = path.match(/^\/jobs\/([^/]+)/)?.[1] ?? null;
  const job = useQuery({ queryKey: ["job", jobId], queryFn: () => loadJob(jobId!), enabled: !!jobId });
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const s = useRef({
    on: false, local: false, rec: null as Recognition | null, guide: null as Guide | null, target: null as string | null, partial: "", message: "", asking: false, answeredAt: 0,
  }).current;
  /* An unknown job counts as secure until it has loaded. */
  const secure = !!jobId && (job.data?.secureSite ?? true);

  const current = () => questions().find((q) => q.key === s.guide?.current);
  function mark() {
    document.querySelectorAll(".dictq").forEach((e) => e.classList.remove("dictq"));
    const q = s.on ? current() : undefined;
    (q?.el.closest("label.check") ?? q?.el)?.classList.add("dictq");
  }
  function stop(message = "") {
    const q = current();
    if (q) leave(q.el);
    const rec = s.rec;
    Object.assign(s, { on: false, rec: null, guide: null, partial: "", message });
    rec?.abort();
    mark();
    draw();
  }
  function ask(q: Question, scroll: boolean) {
    const g = s.guide!;
    g.current = q.key;
    if (g.history.at(-1)?.key !== q.key) g.history.push({ key: q.key, room: roomNow(), step: stepNow() });
    mark();
    if (scroll) (q.el.closest(".field") ?? q.el).scrollIntoView({ block: "center", behavior: "smooth" });
    draw();
  }
  /** The next question not asked yet: on this screen, then the next step, then the next room. */
  async function next() {
    for (let hop = 0; hop < 200 && s.guide; hop++) {
      if (onSurvey() && stepNow() === 0) { steps()[1]?.click(); await wait(120); continue; }
      const all = questions(), at = all.findIndex((q) => q.key === s.guide!.current);
      const q = all.slice(at + 1).find((x) => !s.guide!.asked.has(x.key));
      if (q) return ask(q, true);
      s.guide.current = null;
      if (!onSurvey()) return stop("Nothing else to fill on this screen. Voice entry stopped.");
      const pills = steps(), i = stepNow(), rooms = roomButtons(), r = roomNow();
      if (i < pills.length - 1) pills[i + 1]!.click();
      else if (r >= 0 && r < rooms.length - 1) {
        s.guide.said = "Room done. On to the next one.";
        rooms[r + 1]!.click();
        await wait(150);
        steps()[1]?.click();
      } else return stop("That's every room done. Voice entry stopped.");
      await wait(150);
      if (roomNow() === r && stepNow() === i) return stop("Voice entry stopped: this step can't be left yet.");
    }
  }
  async function back(q: Question) {
    const g = s.guide!;
    leave(q.el);
    if (g.history.at(-1)?.key === q.key) g.history.pop();
    const prev = g.history.pop();
    if (!prev) { g.said = "Nothing to go back to."; return draw(); }
    if (onSurvey() && prev.room !== roomNow()) { roomButtons()[prev.room]?.click(); await wait(150); }
    if (onSurvey() && prev.step !== stepNow()) { steps()[prev.step]?.click(); await wait(150); }
    if (!s.guide) return;
    const found = questions().find((x) => x.key === prev.key);
    if (!found) { g.said = "That box isn't on the screen any more."; return next(); }
    g.asked.delete(prev.key);
    g.said = "Back one.";
    ask(found, true);
  }
  async function heard(text: string) {
    const g = s.guide, said = text.trim();
    if (!g || !said) return;
    const command = spokenCommand(said), q = current();
    if (command === "stop") return stop("Voice entry stopped.");
    if (!q) return next();
    s.answeredAt = Date.now();
    g.said = "";
    if (command === "back") return back(q);
    if (command) {
      if (command === "section") {
        for (const x of questions()) if (x.section === q.section) g.asked.add(x.key);
        g.said = "Next section.";
      }
      g.asked.add(q.key);
      leave(q.el);
      await wait(60);
      return next();
    }
    const again = (message: string) => { g.said = message; draw(); };
    if (q.kind === "notes") {
      const v = q.el.value;
      write(q.el, v ? `${v}${/\s$/.test(v) ? "" : " "}${said}` : said);
      return again('Say "next" when finished.');
    }
    if (q.kind === "number") {
      const n = spokenNumber(said);
      if (n === null) return again(`Didn't catch a number in "${said}". Try again, or say "next".`);
      write(q.el, String(n));
      g.said = `${q.label}: ${n}`;
    } else if (q.el instanceof HTMLSelectElement) {
      const options = [...q.el.options].filter((o) => o.value && !o.disabled), o = options[spokenOption(options.map((x) => clean(x.textContent)), said)];
      if (!o) return again(`No choice matched "${said}". Try again, or say "next".`);
      write(q.el, o.value);
      g.said = `${q.label}: ${clean(o.textContent)}`;
    } else if (q.kind === "tick") {
      const yes = spokenYesNo(said);
      if (yes === null) return again(`Say "yes" or "no" for "${q.label}", or "next".`);
      if ((q.el as HTMLInputElement).checked !== yes) q.el.click();
      g.said = `${q.label}: ${yes ? "yes" : "no"}`;
    } else {
      write(q.el, said);
      g.said = `${q.label}: ${said}`;
    }
    g.asked.add(q.key);
    leave(q.el);
    await wait(80);
    return next();
  }

  function listen() {
    const rec = new Recogniser!();
    rec.lang = LANG;
    rec.continuous = rec.interimResults = true;
    if (s.local) rec.processLocally = true;
    rec.onresult = (e) => {
      if (s.rec !== rec) return;
      let partial = "", final = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) final += r[0].transcript; else partial += r[0].transcript;
      }
      s.partial = partial;
      if (final) void heard(final); else draw();
    };
    rec.onerror = (e) => { if (s.rec === rec && e.error !== "no-speech" && e.error !== "aborted") stop(FAILED[e.error] ?? "The microphone or speech service stopped. Try again."); };
    /* Browsers close the microphone after a silence: open it again until the person stops. */
    rec.onend = () => { if (s.rec === rec && s.on) setTimeout(() => { if (s.rec === rec && s.on) listen(); }, 250); };
    s.rec = rec;
    try { rec.start(); } catch { stop("Voice entry didn't start. Try again in a moment."); }
  }
  function begin() {
    Object.assign(s, { on: true, asking: false, message: "", guide: { asked: new Set(), current: null, said: "", history: [] } });
    listen();
    if (!s.on) return;
    /* From the last box tapped, unless one above it is still empty: then from the top. */
    const all = questions(), at = all.findIndex((q) => q.key === s.target);
    if (at > 0 && !all.slice(0, at).some((q) => q.kind !== "tick" && q.kind !== "notes" && !valueOf(q))) ask(all[at]!, true);
    else void next();
  }
  async function toggle() {
    if (s.on) return stop();
    if (s.asking || s.message) { s.asking = false; s.message = ""; return draw(); }
    s.local = (await Recogniser!.available?.({ langs: [LANG], processLocally: true }).catch(() => "")) === "available";
    if (!s.local && secure) { s.message = "Voice entry is off for this secure site: this browser would send the sound to an outside service."; return draw(); }
    if (!s.local && localStorage.getItem(CONSENT) !== "yes") { s.asking = true; return draw(); }
    begin();
  }

  useEffect(() => { if (s.on) stop(); else if (s.message || s.asking) { s.message = ""; s.asking = false; draw(); } }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (s.on && secure && !s.local) stop(); }, [secure]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!Recogniser) return;
    document.body.classList.add("hasdict");
    const onFocus = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof Element) || !el.closest("#main")) return;
      const q = questions().find((x) => x.el === el);
      if (!q) return;
      s.target = q.key;
      /* A box opened by a spoken answer takes the cursor by itself: that isn't a tap. */
      if (s.on && s.guide && q.key !== s.guide.current && Date.now() - s.answeredAt > 500) ask(q, false);
      else if (!s.on && s.message) { s.message = ""; draw(); }
    };
    const onHide = () => { if (document.hidden && s.on) stop("Voice entry stopped when the page was hidden. Tap the microphone to carry on."); };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.body.classList.remove("hasdict");
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("visibilitychange", onHide);
      const rec = s.rec;
      s.on = false;
      s.rec = null;
      rec?.abort();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!Recogniser) return null;
  const q = s.on ? current() : undefined, choices = q?.el instanceof HTMLSelectElement ? [...q.el.options].filter((o) => o.value).map((o) => clean(o.textContent)) : [];
  const small = { fontSize: 13 };
  return (
    <div id="dictBox" className={s.on ? "on" : ""}>
      {(s.on || s.message || s.asking) && (
        <div id="dictTip" role="status" aria-live="polite">
          {s.on ? <>
            {s.guide?.said && <div className="muted" style={small}>{s.guide.said}</div>}
            {q ? <>
              <div className="dq">{prompt(q)}</div>
              {hint(q) && <div className="muted" style={small}>{hint(q)}</div>}
              {choices.length > 0 && <ul className="dopts">{choices.slice(0, 12).map((c, i) => <li key={i}>{c}</li>)}{choices.length > 12 && <li className="muted">and {choices.length - 12} more</li>}</ul>}
            </> : <b>Listening</b>}
            {s.partial && <div className="dpart">{s.partial}</div>}
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Say "next" to skip, "next section" to skip this section, "back" for the last one, "stop" to finish, or tap the microphone.</div>
          </> : s.asking ? <div className="stack" style={{ gap: 8 }}>
            <span>This browser turns speech into text on its maker's servers, so what you say while the microphone is on is sent there. Don't say anything confidential.</span>
            <span className="row" style={{ gap: 8 }}>
              <button className="btn small primary" onClick={() => { localStorage.setItem(CONSENT, "yes"); begin(); }}>Use voice entry</button>
              <button className="btn small" onClick={() => { s.asking = false; draw(); }}>Cancel</button>
            </span>
          </div> : s.message}
        </div>
      )}
      <button id="dictBtn" type="button" aria-label={s.on ? "Stop voice entry" : "Start voice entry"} aria-pressed={s.on} onPointerDown={(e) => e.preventDefault()} onClick={() => void toggle()}>
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" /></svg>
      </button>
    </div>
  );
}
