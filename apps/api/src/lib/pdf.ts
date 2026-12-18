import PDFDocument from "pdfkit";
import { LOGO_COLOURS, LOGO_INNER, LOGO_VIEWBOX, ZONE, r2 } from "@surveypad/engine";

export const company = {
  name: process.env.COMPANY_NAME ?? "Crown FM",
  lines: (process.env.COMPANY_ADDRESS ?? "Unit 3, Easter Court|Europa Boulevard|Gemini Business Park|Warrington|Cheshire|WA5 7ZB").split("|").filter(Boolean),
  phone: process.env.COMPANY_PHONE ?? "+44 (0) 1925 229772",
  termsUrl: process.env.COMPANY_TERMS_URL ?? "https://www.crownflooring.co.uk/pdf/crown-flooring-trading-tandcs.pdf",
};

export const BLUE = "#0063a3", YELLOW = "#ffd600", INK = "#000000";
/** Points in a millimetre: the documents are laid out in millimetres. */
const MM = 72 / 25.4;
export const money = (v: number) => r2(v).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dmy = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: ZONE });

/** Draws Crown FM's logo from its own outlines. Position and height in points. */
function drawLogo(doc: PDFKit.PDFDocument, x: number, y: number, height: number) {
  doc.save().translate(x, y).scale(height / LOGO_VIEWBOX.height);
  for (const [, tag, text] of LOGO_INNER.matchAll(/<(\w+) ([^>]*)>/g)) {
    const a = Object.fromEntries([...text!.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!])), n = (k: string) => Number(a[k] ?? 0);
    if (tag === "path") doc.path(a.d!);
    else if (tag === "circle") doc.circle(n("cx"), n("cy"), n("r"));
    else if (tag === "rect") doc.roundedRect(n("x"), n("y"), n("width"), n("height"), n("rx"));
    else doc.path(`M${a.points}Z`);
    doc.fill(LOGO_COLOURS[a.class!]!, a["fill-rule"] === "evenodd" ? "even-odd" : "non-zero");
  }
  doc.restore();
}

export interface TextStyle { size?: number; bold?: boolean; italic?: boolean; color?: string; align?: "left" | "center" | "right"; link?: string }

/** A page measured in millimetres, with text placed by its baseline. */
export function sheet(options: { landscape?: boolean; title: string }) {
  const doc = new PDFDocument({
    size: "A4", layout: options.landscape ? "landscape" : "portrait", margin: 0, bufferPages: true, info: { Title: options.title, Author: company.name },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const font = ({ size = 9, bold, italic }: TextStyle) => doc.font(bold ? "Helvetica-Bold" : italic ? "Helvetica-Oblique" : "Helvetica").fontSize(size);
  const text = (t: string, x: number, y: number, style: TextStyle = {}) => {
    font(style).fillColor(style.color ?? INK);
    const w = doc.widthOfString(t), left = x * MM - (style.align === "right" ? w : style.align === "center" ? w / 2 : 0);
    doc.text(t, left, y * MM, { lineBreak: false, baseline: "alphabetic", ...(style.link ? { link: style.link, underline: true } : {}) });
  };
  /** Cuts a text into lines that fit a width. Words longer than the line are cut too. */
  const split = (t: string, width: number, style: TextStyle = {}): string[] => {
    font(style);
    const max = width * MM, fits = (s: string) => doc.widthOfString(s) <= max;
    return t.split("\n").flatMap((p) => {
      const lines: string[] = [];
      let line = "";
      for (let word of p.split(" ")) {
        const longer = line ? `${line} ${word}` : word;
        if (fits(longer)) { line = longer; continue; }
        if (line) lines.push(line);
        while (!fits(word) && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && !fits(word.slice(0, n))) n--;
          lines.push(word.slice(0, n));
          word = word.slice(n);
        }
        line = word;
      }
      return [...lines, line];
    });
  };
  return {
    doc, text, split,
    fill: (x: number, y: number, w: number, h: number, color = BLUE) => { doc.rect(x * MM, y * MM, w * MM, h * MM).fill(color); },
    box: (x: number, y: number, w: number, h: number) => { doc.lineWidth(0.3 * MM).rect(x * MM, y * MM, w * MM, h * MM).stroke(BLUE); },
    rule: (x: number, y: number, w: number) => { doc.lineWidth(0.5).moveTo(x * MM, y * MM).lineTo((x + w) * MM, y * MM).stroke("#dcdcdc"); },
    logo: (x: number, y: number, width: number) => { if (company.name === "Crown FM") drawLogo(doc, x * MM, y * MM, (width * MM * LOGO_VIEWBOX.height) / LOGO_VIEWBOX.width); },
    addPage: () => { doc.addPage(); },
    /** Writes the footers once the number of pages is known, then closes the document. */
    finish: (footer: (page: number, pages: number) => void): Promise<Buffer> => {
      const { count } = doc.bufferedPageRange();
      for (let i = 0; i < count; i++) { doc.switchToPage(i); footer(i + 1, count); }
      doc.end();
      return done;
    },
  };
}
