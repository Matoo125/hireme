// The design system stays the one source of colors, type and radii: bun test (in web/).

import { expect, test } from "bun:test";
import path from "path";

const PUBLIC = path.join(import.meta.dir, "..", "public");
const read = async (file: string) =>
  (await Bun.file(path.join(PUBLIC, file)).text()).replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = await read("tokens.css");
const style = await read("style.css");
const declarations = [...style.matchAll(/([\w-]+)\s*:\s*([^;{}]+);/g)].map(([, prop, value]) => ({ prop, value }));
const using = (bad: (d: { prop: string; value: string }) => boolean) =>
  declarations.filter(bad).map((d) => `${d.prop}: ${d.value}`);

test("style.css has no literal colors", () => {
  expect(using((d) => /#[0-9a-f]{3,8}\b|\b(rgb|hsl)a?\(/i.test(d.value))).toEqual([]);
});

test("style.css takes type sizes, weights and radii from tokens", () => {
  expect(using((d) => d.prop === "font-size" && /\d(rem|px)\b/.test(d.value))).toEqual([]);
  expect(using((d) => d.prop === "font-weight" && /^\d/.test(d.value))).toEqual([]);
  // 50% is a circle and 0 is square: shapes, not steps of the scale.
  expect(using((d) => d.prop === "border-radius" && /\d(rem|em|px)\b/.test(d.value))).toEqual([]);
});

test("every variable used without a fallback is defined", () => {
  const defined = new Set([...(tokens + style).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const used = [...(tokens + style).matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);
  expect([...new Set(used)].filter((name) => !defined.has(name))).toEqual([]);
});
