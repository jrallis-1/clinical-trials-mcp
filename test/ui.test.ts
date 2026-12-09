import { describe, expect, it } from "vitest";
import { PAGE } from "../src/ui.js";

const script = PAGE.slice(PAGE.indexOf("<script>") + "<script>".length, PAGE.indexOf("</script>"));

describe("demo page", () => {
  it("embeds a script that parses", () => {
    expect(() => new Function(script)).not.toThrow();
  });

  it("strips markdown backslash escapes before rendering", () => {
    const m = script.match(/text\.replace\((\/.*?\/g), "\$1"\)/);
    expect(m).toBeTruthy();
    const re = new Function(`return ${m![1]}`)() as RegExp;
    expect("\\Note: a \\* star, \\# hash, \\[x\\]".replace(re, "$1")).toBe("Note: a * star, # hash, [x]");
  });

  it("has a favicon and description so the tab and link previews look finished", () => {
    expect(PAGE).toContain('rel="icon"');
    expect(PAGE).toContain('name="description"');
  });
});
