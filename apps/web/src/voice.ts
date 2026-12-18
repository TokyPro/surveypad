/** Voice entry: what was said, turned into a number, a choice or a command. No page or microphone here. */

const NUM_WORDS: Record<string, number> = {
  zero: 0, oh: 0, nought: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NUM_SKIP = new Set(["and", "a", "metres", "meters", "metre", "meter", "m", "percent", "per", "cent", "pounds", "pound", "quid", "mm", "is", "about"]);

/** "3.45", "3 point 4 5", "three point four five", "twelve and a half", "£12.50" give a number; null if none was heard. */
export function spokenNumber(said: string): number | null {
  const t = said.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1")
    .replace(/(\d)\s*(?:point|\.)\s*((?:\d\s*)+)/g, (_m, a: string, b: string) => `${a}.${b.replace(/\s/g, "")}`);
  const digits = t.match(/\d+(\.\d+)?/);
  if (digits) return Number(digits[0]) + (/\d\s+and\s+a\s+half/.test(t) ? 0.5 : 0);
  let big = 0, cur = 0, seen = false, inDec = false, dec = "";
  for (const x of t.split(/[^a-z]+/).filter(Boolean)) {
    const n = Object.hasOwn(NUM_WORDS, x) ? NUM_WORDS[x]! : null;
    if (x === "point" || x === "dot") inDec = seen = true;
    else if (n !== null) {
      seen = true;
      if (inDec) dec += String(n); else cur += n;
    } else if (x === "hundred" && !inDec) { cur = (cur || 1) * 100; seen = true; }
    else if (x === "thousand" && !inDec) { big += (cur || 1) * 1000; cur = 0; seen = true; }
    else if (x === "half" && seen) return big + cur + 0.5;
    else if (!NUM_SKIP.has(x) && seen) break;
  }
  return seen ? Number(`${big + cur}${dec ? `.${dec}` : ""}`) : null;
}

function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}
const similar = (a: string, b: string) => (a.length || b.length ? 1 - editDistance(a, b) / Math.max(a.length, b.length) : 0);

/** 0 to 1: how alike the words are to a choice, whole, as part of it, or word by word. */
function likeness(said: string, option: string) {
  const a = said.replace(/ /g, ""), b = option.replace(/ /g, "");
  let part = 0;
  for (let i = 0; i + a.length <= b.length; i++) part = Math.max(part, similar(a, b.slice(i, i + a.length)));
  const sw = said.split(" ").filter((x) => x.length > 2), ow = option.split(" ");
  const words = sw.length ? sw.reduce((t, x) => t + Math.max(...ow.map((y) => similar(x, y))), 0) / sw.length : 0;
  return Math.max(similar(a, b), part * 0.95, words * 0.9);
}

/** The choice closest to what was said, so a misheard "broad loop carpet" still finds "Broadloom carpet". Returns its position, or -1. */
export function spokenOption(options: string[], text: string): number {
  const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  const said = norm(text), words = options.map(norm);
  if (!said) return -1;
  let best = -1, score = 0;
  const take = (i: number, s: number) => { if (s > score) { best = i; score = s; } };
  words.forEach((w, i) => w && take(i, w === said ? 1000 : w.includes(said) ? 500 + said.length : said.includes(w) ? 100 + w.length : 0));
  if (best >= 0) return best;
  words.forEach((w, i) => w && take(i, likeness(said, w)));
  return score >= 0.6 ? best : -1;
}

export type Command = "stop" | "back" | "section" | "next" | null;
export function spokenCommand(text: string): Command {
  const t = text.trim().toLowerCase().replace(/[.!?,]+$/g, "");
  if (/^(stop|stop listening|finish|finished|end|that's all|that is all)$/.test(t)) return "stop";
  if (/^(back|go back|previous|previous question|back one)$/.test(t)) return "back";
  if (/^(skip|next|skip this|skip the|go to the next|go to next) section$/.test(t)) return "section";
  if (/^(next|skip|skip it|next one|next question|next group|pass|keep|keep it|same|no change)$/.test(t)) return "next";
  return null;
}
export function spokenYesNo(text: string): boolean | null {
  const t = text.trim().toLowerCase();
  if (/^(no|nope|not needed|not required|none|negative|untick)\b/.test(t)) return false;
  return /^(yes|yeah|yep|yup|tick|tick it|correct|it is|there is|needed|required)\b/.test(t) ? true : null;
}
