import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { bookmarkScript, plainBookmarkScript } from "../build.mjs";
import { minify, minifyCss, shortNames, tokens } from "../minify.mjs";

test("comments and spaces go, meaning stays", () => {
  assert.equal(minify("a = b + +c; // note\nx = 6 / 2 / 1;"), "a=b+ +c;x=6/2/1;");
  assert.equal(minify("return /[/ ]{2} x/g .test(s)"), "return/[/ ]{2} x/g.test(s)");
  assert.equal(minify("a()\nb()\n.c()"), "a()\nb().c()");
  assert.equal(minify("a++\nb"), "a++\nb");
  assert.equal(minify('x = "a  //  b" /* c */ + \'d\''), 'x="a  //  b"+\'d\'');
  assert.equal(minify("x = `a  ${ b + `${ c }  }` }  \\` d`"), "x=`a  ${b+`${c}  }`}  \\` d`");
  assert.equal(minify('"“…”"'), '"\\u201c\\u2026\\u201d"');
  assert.equal(minifyCss(".a { b: c;\n  d: e; }\n.f, .g:h { }"), ".a{b:c;d:e}.f,.g:h{}");
});

test("only names that cannot be properties get short ones", () => {
  const names = (js) => [...shortNames(tokens(js).list).keys()].sort();
  assert.deepEqual(names("const first = 1; const second = 2; f({ second }); g(first)"), ["first"]);
  assert.deepEqual(names("const alpha = 1; x.alpha; const gamma = 1; y?.gamma"), []);
  assert.deepEqual(names("const alpha = 1; y = { alpha: 2 }; const delta = 3; z = { ...delta }"), ["delta"]);
  assert.deepEqual(names("const alpha = 1; const o = { async alpha() {} }"), []);
  assert.deepEqual(names("const { alpha } = o; const fetch = 1; const document = 2"), []);
  assert.equal(vm.runInNewContext(minify("const outer = 2; const twice = (outer) => `${outer * 2}`; twice(outer + 1)")), "6");
  assert.throws(() => minify("const $a = 1"));
});

test("the bookmark keeps every string and regular expression", () => {
  const kept = (js) => {
    const out = [];
    const visit = (list) => list.forEach(({ text, parts }) => {
      if (parts) parts.forEach((p) => (typeof p === "string" ? out.push(p) : visit(p)));
      else if (/^["'/]./.test(text)) out.push(text);
    });
    visit(tokens(js).list);
    return out.map((t) => t.replace(/\\u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
  };
  const before = kept(plainBookmarkScript());
  const after = kept(bookmarkScript());
  const isCss = (t) => t.includes(":host");
  assert.ok(before.length > 500);
  assert.deepEqual(after.filter((t) => !isCss(t)), before.filter((t) => !isCss(t)));
});
