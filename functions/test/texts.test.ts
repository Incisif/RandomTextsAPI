import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import { AddressInfo } from "node:net";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Firestore } from "firebase-admin/firestore";
import createApp from "../src/server";

type Doc = Record<string, string>;

const TEXT = { title: "La mer", author: "Ada", content: "vague", language: "fr" };

let texts: Record<string, Doc>;
let server: Server;
let baseUrl: string;

// Only what the routes use of Firestore; nothing reaches the network.
const db = {
  collection: (name: string) => {
    assert.equal(name, "texts");
    return {
      get: async () =>
        Object.entries(texts).map(([id, text]) => ({ id, data: () => text })),
      add: async (text: Doc) => {
        texts.added = text;
        return { id: "added" };
      },
      doc: (id: string) => ({
        get: async () => ({ exists: id in texts, data: () => texts[id] }),
        delete: async () => void delete texts[id],
      }),
    };
  },
} as unknown as Firestore;

before(async () => {
  initializeApp({ projectId: "test-project" });
  (getAuth() as any).verifyIdToken = async (token: string) => {
    if (token === "admin") return { uid: "admin-uid", role: "admin" };
    if (token === "alice") return { uid: "alice-uid" };
    throw new Error("invalid token");
  };
  await new Promise<void>((resolve) => {
    server = createApp(db).listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

beforeEach(() => {
  texts = { sea: { ...TEXT } };
});

const call = (method: string, path: string, token?: string, body?: unknown) =>
  fetch(baseUrl + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("getAllTexts: public, each text has its ID", async () => {
  const res = await call("GET", "/texte/getAllTexts");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [{ id: "sea", ...TEXT }]);
});

test("getText: public, 404 for an unknown text", async () => {
  const res = await call("GET", "/texte/getText/sea");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), TEXT);
  assert.equal((await call("GET", "/texte/getText/none")).status, 404);
});

test("addText and deleteText: refused to everyone but admins", async () => {
  for (const token of [undefined, "wrong", "alice"]) {
    const added = await call("POST", "/texte/addText", token, TEXT);
    const deleted = await call("DELETE", "/texte/deleteText/sea", token);
    assert.equal(added.status, 403, `token: ${token}`);
    assert.equal(deleted.status, 403, `token: ${token}`);
  }
  assert.deepEqual(Object.keys(texts), ["sea"]);
});

test("addText: an admin stores known fields only", async () => {
  const body = { ...TEXT, extra: "x" };
  assert.equal((await call("POST", "/texte/addText", "admin", body)).status, 201);
  assert.deepEqual(texts.added, TEXT);
});

test("addText: 400 when a field is missing", async () => {
  for (const field of Object.keys(TEXT)) {
    const body = { ...TEXT, [field]: undefined };
    const res = await call("POST", "/texte/addText", "admin", body);
    assert.equal(res.status, 400, field);
  }
  assert.deepEqual(Object.keys(texts), ["sea"]);
});

test("deleteText: an admin deletes the text", async () => {
  const res = await call("DELETE", "/texte/deleteText/sea", "admin");
  assert.equal(res.status, 200);
  assert.deepEqual(texts, {});
});

test("CORS: only Fastype is allowed", async () => {
  const allowed = async (origin: string) =>
    (await fetch(`${baseUrl}/texte/getAllTexts`, { headers: { Origin: origin } }))
      .headers.get("access-control-allow-origin");
  assert.equal(
    await allowed("https://fastype.desem.dev"),
    "https://fastype.desem.dev"
  );
  assert.equal(await allowed("https://example.com"), null);
});
