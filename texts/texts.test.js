const { test } = require("node:test");
const assert = require("node:assert/strict");
const { errorsOf } = require("./rules");
const texts = require("./texts.json");

for (const text of texts) {
  test(`${text.difficulty} : ${text.title}`, () => assert.deepEqual(errorsOf(text), []));
}

test("au moins 10 textes par niveau", () => {
  for (const level of ["easy", "medium", "hard"]) {
    assert.ok(texts.filter(({ difficulty }) => difficulty === level).length >= 10, level);
  }
});

test("identifiants et titres uniques", () => {
  assert.equal(new Set(texts.map(({ id }) => id)).size, texts.length);
  assert.equal(new Set(texts.map(({ title }) => title)).size, texts.length);
});

test("un mauvais texte est refusé", () => {
  const bad = { id: "x", title: "Forêt", difficulty: "easy", language: "fr", content: "forêt forêt" };
  assert.ok(errorsOf(bad).length >= 3);
});
