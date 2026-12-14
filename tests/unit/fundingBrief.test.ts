import { describe, expect, it } from "vitest";
import { articleText, googleNewsId, openableUrl } from "@/lib/domain/fundingArticle";
import { asBrief, briefFigures, briefHasFacts, briefLine, checkBrief, type BriefAnswer } from "@/lib/domain/fundingBrief";

// Made-up companies and figures only.
const answer = (p: Partial<BriefAnswer>): BriefAnswer => ({
  money: "new",
  business: "",
  traction: "",
  useOfFunds: "",
  whyNow: "",
  valuation: "",
  earlier: "",
  investorView: "",
  founderView: "",
  market: "",
  other: "",
  ...p,
});
const src = [{ outlet: "Entrackr", url: "https://example.com/a" }];

describe("funding briefs", () => {
  it("keeps a line only when its numbers are in the articles", () => {
    const text = "Zorbex raised Rs 168 crore. Revenue rose 145% to Rs 70 Cr in FY26 from Rs 28 Cr. It runs 1,200 stores.";
    const { brief, dropped } = checkBrief(
      answer({
        business: "Makes bubble tea for tier II cities",
        traction: "Revenue up 145% to Rs 70 Cr in FY26; 1,200 stores",
        valuation: "About $90 million", // not in the article: made up
        useOfFunds: "  More   stores  ",
      }),
      text,
      src,
    );
    expect(brief.traction).toBe("Revenue up 145% to Rs 70 Cr in FY26; 1,200 stores");
    expect(brief.useOfFunds).toBe("More stores");
    expect(brief.valuation).toBeUndefined();
    expect(brief.business).toBe("Makes bubble tea for tier II cities");
    expect(dropped).toBe(1);
    expect(brief.sources).toEqual(src);
  });
  it("reads a stored brief safely and gives the notes one line", () => {
    expect(asBrief(null)).toBeNull();
    expect(asBrief({ money: "maybe" })).toBeNull();
    const b = asBrief({ money: "mixed", traction: "Profitable in FY26", sources: [{ outlet: "X", url: "javascript:alert(1)" }, ...src], extra: "ignored" });
    expect(b).toEqual({ money: "mixed", traction: "Profitable in FY26", sources: src });
    expect(briefHasFacts(b)).toBe(true);
    expect(briefHasFacts(asBrief({ money: "unclear", sources: [] }))).toBe(false);
    expect(briefLine(b)).toBe("part new money, part shares sold by existing holders; traction: Profitable in FY26");
    expect(briefFigures([asBrief({ money: "new", sources: [], traction: "Revenue up 71% to $140 million", valuation: "$1.2 billion" }), null])).toEqual({ dollars: [140, 1200], percents: [71], rupees: [] });
  });
  it("pulls an article's text from its page", () => {
    const body = "Zorbex has raised Rs 50 crore in a round led by Fund One. ".repeat(8);
    const ld = `<html><script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "NewsArticle", articleBody: `<p>${body}</p>` }] })}</script><p>Sign up for our newsletter today and never miss a thing again.</p></html>`;
    expect(articleText(ld)).toBe(body.trim());
    const paras = `<p>Short</p><p>Zorbex &amp; Co has raised &#8377;50 crore in a round led by Fund One and others.</p><script>var x = "<p>no</p>"</script>`;
    expect(articleText(paras)).toBe("Zorbex & Co has raised ₹50 crore in a round led by Fund One and others.");
    expect(articleText("<p>x</p>")).toBe("");
  });
  it("opens only public news addresses", () => {
    expect(openableUrl("https://example.com/news/1")?.hostname).toBe("example.com");
    for (const bad of ["file:///etc/passwd", "http://localhost/x", "http://127.0.0.1/x", "http://10.0.0.5/", "https://[::1]/", "http://intranet/", "https://example.com:8443/", "https://user:pw@example.com/", "https://db.internal/", "javascript:alert(1)", "not a url"]) expect(openableUrl(bad)).toBeNull();
    expect(googleNewsId("https://news.google.com/rss/articles/CBMiAbc_12-x?oc=5")).toBe("CBMiAbc_12-x");
    expect(googleNewsId("https://example.com/articles/1")).toBeNull();
  });
});
