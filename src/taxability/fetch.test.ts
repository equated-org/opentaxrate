import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { looseForTest, pageText, quoteOnPage, quoteSpan } from "./fetch.js";

describe("quotes on a cited page", () => {
  it("reads a compressed JSON response without stripping HTML from its strings", () => {
    const record = { placeId: 17, item: "Children's Diapers", decision: "Taxable" };
    const raw = JSON.stringify({ answers: [{ explanation: "<p>Published guidance</p>" }, record] });
    const text = pageText(gzipSync(raw));
    expect(text).toBe(raw);
    expect(quoteOnPage(text!, JSON.stringify(record))).toBe(true);
    expect(pageText(new Uint8Array([0x1f, 0x8b, 0x00]))).toBeNull();
  });
  it("reads a page's text the way its quotes were copied: entities decoded once, daily columns ignored", () => {
    const html = new TextEncoder().encode("<html><body><p>Under Tax Law &sect;1105(c) the caterer&#8217;s charge &mdash; staff &amp; rentals &#x2013; is taxable; &amp;sect; stays.</p><script>x()</script></body></html>");
    expect(pageText(html)).toBe("Under Tax Law §1105(c) the caterer’s charge — staff & rentals – is taxable; &sect; stays.");
    const csv = (days: string) => new TextEncoder().encode(`"Id","Title","New","daydiff"\n"2","Clothing, Footwear","FALSE","${days}"\n`);
    expect(pageText(csv("2626"), { ignoreColumns: ["New", "daydiff"] })).toBe(pageText(csv("2627"), { ignoreColumns: ["New", "daydiff"] }));
    expect(pageText(csv("2626"), { ignoreColumns: ["New", "daydiff"] })).toBe("Id,Title\n2,Clothing, Footwear");
    // A tag before punctuation leaves a space in the text; the quote is still found as the page writes it.
    const abbr = pageText(new TextEncoder().encode("<html><body><p>Sales (excluding <abbr>HST</abbr>) of not more than $4.</p></body></html>"))!;
    expect(quoteOnPage(abbr, "Sales (excluding HST) of not more than $4.")).toBe(true);
    expect(quoteOnPage(abbr, "Sales (excluding GST) of not more than $4.")).toBe(false);
  });

  it("reads a page in its own encoding: windows-1252, UTF-16 and Word .doc copies have no U+FFFD runs", () => {
    const bytes = (...parts: Array<string | number[]>) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));
    // Pennsylvania's code: windows-1252 curly quotes, no charset said.
    const pa = pageText(bytes("<html><body><p>Used in the person", [0x92], "s business by ", [0x91, 0x91], "D", [0x92, 0x92], " ", [0x95], " is subject to tax.</p></body></html>"))!;
    expect(pa).not.toContain("\ufffd");
    expect(quoteOnPage(pa, "Used in the person’s business by ‘‘D’’ • is subject to tax.")).toBe(true);
    // Nevada's: a declared windows-1252 page with a non-breaking space run.
    const nv = pageText(bytes('<html><head><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body><p>seller:', [0xa0, 0xa0, 0xa0], "(1) Two</p></body></html>"))!;
    expect(nv).not.toContain("\ufffd");
    expect(quoteOnPage(nv, "seller: (1) Two")).toBe(true);
    // Valid UTF-8 stays UTF-8 whatever the page declares; a stray windows-1252 byte in it is read as one.
    const mixed = pageText(new Uint8Array([...new TextEncoder().encode('<html><head><meta charset="iso-8859-1"></head><body><p>Caf\u00e9 food \u2014 the buyer'), 0x92, ...new TextEncoder().encode("s tax</p></body></html>")]))!;
    expect(mixed).toBe("Café food — the buyer’s tax");
    expect(pageText(new TextEncoder().encode('<html><head><meta charset="windows-1252"></head><body><p>Caf\u00e9 \u2014 ok</p></body></html>'))).toBe("Café — ok");
    // A UTF-8 byte-order mark, and HTML's &#146; (a windows-1252 quote by number).
    expect(pageText(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("<html><body><p>the buyer&#146;s</p></body></html>")]))).toBe("the buyer’s");
    // South Dakota's rule: a Word page saved as UTF-16LE HTML, no mark.
    const sd = pageText(new Uint8Array(Buffer.from("<html><body><p>The following are taxable: (2) Designing of computer systems;</p></body></html>", "utf16le")))!;
    expect(sd).toBe("The following are taxable: (2) Designing of computer systems;");
    expect(pageText(new Uint8Array([0xff, 0xfe, ...Buffer.from("plain text, marked", "utf16le")]))).toBe("plain text, marked");
    // Florida's rule: an OLE2 Word .doc, its text in windows-1252, paragraphs ending in CR.
    const doc = bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], new Array(64).fill(0), new Array(40).fill(0xff), [0, 0], "12A-1.032 Computer Software.\rHowever, where the vendor, at the customer", [0x92], "s request, modifies a program, it is not subject to tax.\r", [0, 0, 0], "Times New Roman", [0, 1, 2], ...[Buffer.from("Title", "utf16le")].map((b) => [...b]));
    const fl = pageText(doc)!;
    expect(fl).not.toContain("\ufffd");
    expect(fl).not.toMatch(/\xff/);
    expect(quoteOnPage(fl, "However, where the vendor, at the customer’s request, modifies a program, it is not subject to tax.")).toBe(true);
    expect(fl).toContain("12A-1.032 Computer Software.\n");
  });

  it("finds a quote whose line-end hyphen pdftotext dropped, and loosens nothing else", () => {
    // pdftotext joins "39-26-" and "717(2)(n)" at a line break without the hyphen.
    const statute = "Exempt under section 39-26717(2)(n), C.R.S., are sales of shortterm rentals of\nfarm equipment.";
    expect(quoteOnPage(statute, "Exempt under § 39-26-717(2)(n)")).toBe(false); // the § isn't on the page
    expect(quoteOnPage(statute, "section 39-26-717(2)(n), C.R.S.")).toBe(true);
    expect(quoteOnPage("Under § 39-26717(2)(n) of the statute", "§ 39-26-717(2)(n)")).toBe(true);
    expect(quoteOnPage(statute, "sales of short-term rentals of farm equipment.")).toBe(true);
    // Either side may have the hyphen.
    expect(quoteOnPage("sales of short-term rentals", "sales of shortterm rentals")).toBe(true);
    // Unrelated text, and other numbers, still don't match.
    expect(quoteOnPage(statute, "section 39-26-718(2)(n)")).toBe(false);
    expect(quoteOnPage(statute, "sales of long-term rentals of farm equipment.")).toBe(false);
    expect(quoteOnPage(statute, "short term rentals")).toBe(false);
    expect(quoteOnPage("No dashes on this page.", "-")).toBe(false);
  });

  it("says where a quote is in the original text: the same match quoteOnPage accepts, as the page prints it", () => {
    const at = (text: string, quote: string) => {
      const span = quoteSpan(text, quote);
      return span && text.slice(...span);
    };
    // Case, spacing, line breaks, curly quotes and dashes don't count; the span is the page's own words.
    const page = "Title\n\n  The SALE of “prepared food”\n  —  heated —  is   taxable.\nNext.";
    expect(at(page, 'the sale of "prepared food" - heated - is taxable.')).toBe("The SALE of “prepared food”\n  —  heated —  is   taxable.");
    // The first place it is, as quoteOnPage's includes.
    expect(quoteSpan("ab food. food.", "food.")).toEqual([3, 8]);
    // A space a tag left before punctuation, or after a bracket.
    const abbr = "Sales (excluding HST ) of not more than $4 .";
    expect(at(abbr, "Sales (excluding HST) of not more than $4.")).toBe(abbr);
    expect(at("see ( a ) here", "(a)")).toBe("( a )");
    // The hyphenless fallback only when the quote isn't there with its hyphens.
    const statute = "Exempt under section 39-26717(2)(n), C.R.S., are sales of shortterm rentals of\nfarm equipment.";
    expect(at(statute, "section 39-26-717(2)(n), C.R.S.")).toBe("section 39-26717(2)(n), C.R.S.");
    expect(at(statute, "sales of short-term rentals of farm equipment.")).toBe("sales of shortterm rentals of\nfarm equipment.");
    expect(at("a short-term rental, a shortterm one", "short-term")).toBe("short-term");
    // Characters lower case makes longer, and ones outside the BMP, keep their places.
    expect(at("İstanbul 𝐀 tax is due.", "tax is due.")).toBe("tax is due.");
    expect(at("x İSTANBUL y", "i̇stanbul")).toBe("İSTANBUL");
    // Not on the page, or nothing to find: no span, exactly where quoteOnPage says no.
    for (const [text, quote] of [[statute, "section 39-26-718(2)(n)"], [statute, "short term rentals"], ["No dashes on this page.", "-"], ["text", "   "]] as const) {
      expect(quoteSpan(text, quote)).toBeNull();
      if (quote.trim()) expect(quoteOnPage(text, quote)).toBe(false);
    }
  });

  it("finds spans with the very normalization quoteOnPage uses", () => {
    const samples = ["A  b\t\nC", " ( x ) , y ; z ] ", "‘single’ “double” – en — em", "ΑΒΓ İ ß ﬁ", "-a - b -- c-", "\u00a0nbsp\u2028line\ufeff", "𝐀𝐁 ( [ ] )"];
    for (const s of samples) expect(looseForTest(s).mapped).toBe(looseForTest(s).loose);
    for (const s of samples) for (let i = 0; i < s.length; i++) for (let j = i + 1; j <= s.length; j++) {
      const quote = s.slice(i, j);
      if (!quote.trim()) continue;
      const span = quoteSpan(s, quote);
      expect(Boolean(span)).toBe(quoteOnPage(s, quote));
      if (span) expect(quoteOnPage(s.slice(...span), quote)).toBe(true);
    }
  });
});

describe("rules removed since a baseline", () => {
  it("passes a removal only where a person's approval names it, with who and why", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { approvedRemovals } = await import("./fetch.js");
    const file = path.join(mkdtempSync(path.join(tmpdir(), "otr-approved-")), "approved.json");
    writeFileSync(file, JSON.stringify([
      { rule: "AR food.uncooked 2018-01-01", approved: "owner, 2026-12-18", why: "the code answers from its two kinds" },
      { rule: "ZZ goods.general 2020-01-01", approved: "owner, 2026-12-18", why: "kept, in fact" },
    ]));
    expect(approvedRemovals(file, ["AR food.uncooked 2018-01-01", "KY food.uncooked 2007-07-01"])).toEqual({
      approved: ["AR food.uncooked 2018-01-01"],
      unapproved: ["KY food.uncooked 2007-07-01"],
      unused: ["ZZ goods.general 2020-01-01"],
    });
    writeFileSync(file, JSON.stringify([{ rule: "AR food.uncooked 2018-01-01", approved: " ", why: "x" }]));
    expect(() => approvedRemovals(file, [])).toThrow(/who approved it and why/);
  });
});
