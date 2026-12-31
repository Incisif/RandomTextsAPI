import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import { AddressInfo } from "node:net";
import * as admin from "firebase-admin";
import createApp from "../src/server";

type Doc = Record<string, any>;

const TOKENS: Record<string, Doc> = {
  alice: { uid: "alice-uid", email: "alice@example.com" },
  bob: { uid: "bob-uid", email: "bob@example.com" },
  newcomer: { uid: "new-uid", email: "new@example.com" },
  noEmail: { uid: "phone-uid" },
  admin: { uid: "admin-uid", email: "admin@example.com", role: "admin" },
};

const STATS = {
  totalChars: 100,
  correctChars: 95,
  timeInSecond: 30.5,
  wpm: 38,
  accuracy: 95,
  date: "2026-01-01T10:00:00.000Z",
  level: "easy",
  textTitle: "Titre",
};

let users: Doc[];
let updates: Doc[];
let authUpdates: { uid: string; data: Doc }[];
let server: Server;
let baseUrl: string;

// Only what the routes use of Firestore; nothing reaches the network.
const db = {
  collection: () => ({
    where: (field: string, _op: string, value: unknown) => ({
      get: async () => {
        const docs = users
          .filter((user) => user[field] === value)
          .map((user) => ({
            data: () => user,
            ref: { update: async (data: Doc) => void updates.push(data) },
          }));
        return { empty: docs.length === 0, docs };
      },
    }),
    doc: (id: string) => ({
      get: async () => {
        const user = users.find((user) => `${user.uid}-doc` === id);
        return { exists: user !== undefined, data: () => user };
      },
      update: async (data: Doc) => void updates.push(data),
    }),
    add: async (data: Doc) => {
      users.push(data);
      return { id: "new-doc" };
    },
  }),
} as unknown as admin.firestore.Firestore;

before(async () => {
  admin.initializeApp({ projectId: "test-project" });
  const auth = admin.auth() as any;
  auth.verifyIdToken = async (token: string) => {
    if (!TOKENS[token]) throw new Error("invalid token");
    return TOKENS[token];
  };
  auth.createUser = async () => ({ uid: "standard-uid" });
  auth.updateUser = async (uid: string, data: Doc) => {
    if (!users.some((user) => user.uid === uid)) throw new Error("no user");
    authUpdates.push({ uid, data });
  };

  const app = createApp(db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

beforeEach(() => {
  updates = [];
  authUpdates = [];
  users = [
    { ...TOKENS.alice, role: "user", sessionStats: [STATS] },
    { ...TOKENS.bob, role: "user" },
  ];
});

const call = (
  method: string,
  path: string,
  authorization?: string,
  body?: unknown
) =>
  fetch(baseUrl + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const googleUser = {
  firstName: "New",
  lastName: "Comer",
  signInMethod: "google",
};

const protectedRoutes: [string, string, unknown?][] = [
  ["GET", "/user/getSessionStats/alice-uid"],
  ["PUT", "/user/updateSessionStats/alice-uid", { sessionStats: STATS }],
  ["GET", "/user/userExists/alice@example.com"],
];

for (const [method, path, body] of protectedRoutes) {
  test(`${method} ${path}: 401 without a valid Bearer token`, async () => {
    for (const header of [undefined, "alice", "Bearer", "Bearer forged"]) {
      const res = await call(method, path, header, body);
      assert.equal(res.status, 401, `header: ${header}`);
    }
    assert.equal(updates.length, 0);
  });

  test(`${method} ${path}: 403 with another user's token`, async () => {
    const res = await call(method, path, "Bearer bob", body);
    assert.equal(res.status, 403);
    assert.equal(updates.length, 0);
  });
}

test("getSessionStats: returns the owner's stats", async () => {
  const res = await call(
    "GET",
    "/user/getSessionStats/alice-uid",
    "Bearer alice"
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [STATS]);
});

test("getSessionStats: 404 without stats or without user", async () => {
  for (const [uid, token] of [
    ["bob-uid", "bob"],
    ["new-uid", "newcomer"],
  ]) {
    const res = await call(
      "GET",
      `/user/getSessionStats/${uid}`,
      `Bearer ${token}`
    );
    assert.equal(res.status, 404);
  }
});

const putStats = (sessionStats: unknown, token = "alice") =>
  call(
    "PUT",
    `/user/updateSessionStats/${TOKENS[token].uid}`,
    `Bearer ${token}`,
    { sessionStats }
  );

test("updateSessionStats: stores known fields only", async () => {
  const res = await putStats({ ...STATS, role: "admin" });
  assert.equal(res.status, 200);
  assert.equal(updates.length, 1);
  assert.ok(
    updates[0].sessionStats.isEqual(
      admin.firestore.FieldValue.arrayUnion(STATS)
    )
  );
});

test("updateSessionStats: level and textTitle are optional", async () => {
  const { level, textTitle, ...required } = STATS;
  assert.equal((await putStats(required)).status, 200);
});

test("updateSessionStats: 404 for an unknown user", async () => {
  assert.equal((await putStats(STATS, "newcomer")).status, 404);
});

test("updateSessionStats: 400 for invalid content", async () => {
  const invalid: unknown[] = [
    undefined,
    null,
    "text",
    [STATS],
    {},
    { ...STATS, wpm: "38" },
    { ...STATS, wpm: null },
    { ...STATS, timeInSecond: -1 },
    { ...STATS, accuracy: 101 },
    { ...STATS, correctChars: 101 },
    { ...STATS, date: "yesterday" },
    { ...STATS, level: "impossible" },
    { ...STATS, textTitle: "x".repeat(501) },
  ];
  for (const stats of invalid) {
    const res = await putStats(stats);
    assert.equal(res.status, 400, JSON.stringify(stats));
  }
  assert.equal(updates.length, 0);
});

test("userExists: only reveals existence", async () => {
  const res = await call(
    "GET",
    "/user/userExists/alice%40example.com",
    "Bearer alice"
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { exists: true });
});

test("userExists: 404 when the token's owner has no document", async () => {
  const res = await call(
    "GET",
    "/user/userExists/new@example.com",
    "Bearer newcomer"
  );
  assert.equal(res.status, 404);
});

test("createUser google: refused without a usable token", async () => {
  const body = { ...googleUser, uid: "new-uid", email: "new@example.com" };
  const cases: [string | undefined, number][] = [
    [undefined, 401],
    ["Bearer forged", 401],
    ["Bearer noEmail", 403],
  ];
  for (const [header, status] of cases) {
    const res = await call("POST", "/user/createUser", header, body);
    assert.equal(res.status, status);
  }
  assert.equal(users.length, 2);
});

test("createUser google: uid and email come from the token", async () => {
  const res = await call("POST", "/user/createUser", "Bearer newcomer", {
    ...googleUser,
    uid: "victim-uid",
    email: "victim@example.com",
    role: "admin",
  });
  assert.equal(res.status, 201);
  assert.equal(users[2].uid, "new-uid");
  assert.equal(users[2].email, "new@example.com");
  assert.equal(users[2].role, "user");
});

test("createUser google: 409 when the user exists", async () => {
  const res = await call(
    "POST",
    "/user/createUser",
    "Bearer alice",
    googleUser
  );
  assert.equal(res.status, 409);
});

test("createUser standard: stays public, 409 on duplicates", async () => {
  const body = {
    email: "standard@example.com",
    firstName: "Stan",
    lastName: "Dard",
    password: "test-password",
    signInMethod: "standard",
  };
  const created = await call("POST", "/user/createUser", undefined, body);
  assert.equal(created.status, 201);
  assert.equal(users[2].uid, "standard-uid");
  const duplicate = await call("POST", "/user/createUser", undefined, body);
  assert.equal(duplicate.status, 409);
});

const patchAlice = (body: Doc, token = "admin", doc = "alice-uid-doc") =>
  call("PATCH", `/user/updateUser/${doc}`, `Bearer ${token}`, body);

test("updateUser: the password goes to Auth, never to Firestore", async () => {
  const res = await patchAlice({ password: "test-password", firstName: "Al" });
  assert.equal(res.status, 200);
  assert.deepEqual(authUpdates, [
    { uid: "alice-uid", data: { password: "test-password" } },
  ]);
  assert.deepEqual(updates, [{ firstName: "Al" }]);
});

test("updateUser: a password alone leaves Firestore untouched", async () => {
  assert.equal((await patchAlice({ password: "test-password" })).status, 200);
  assert.equal((await patchAlice({ password: "" })).status, 200);
  assert.equal(authUpdates.length, 1);
  assert.equal(updates.length, 0);
});

test("updateUser: the email is updated in Auth and Firestore", async () => {
  const res = await patchAlice({ email: "alice2@example.com" });
  assert.equal(res.status, 200);
  assert.deepEqual(authUpdates, [
    { uid: "alice-uid", data: { email: "alice2@example.com" } },
  ]);
  assert.deepEqual(updates, [{ email: "alice2@example.com" }]);
});

test("updateUser: 403 for non admins, 404 for unknown users", async () => {
  const body = { password: "test-password" };
  assert.equal((await patchAlice(body, "alice")).status, 403);
  assert.equal((await patchAlice(body, "admin", "unknown")).status, 404);
  assert.equal(authUpdates.length, 0);
  assert.equal(updates.length, 0);
});

test("admin routes: accept the token raw or with Bearer", async () => {
  // An empty body gets 400 from the route itself, once checkAdmin has passed.
  const cases: [string | undefined, number][] = [
    ["admin", 400],
    ["Bearer admin", 400],
    ["alice", 403],
    ["Bearer alice", 403],
    ["Bearer forged", 403],
    [undefined, 403],
  ];
  for (const [header, status] of cases) {
    const res = await call("POST", "/texte/addText", header, {});
    assert.equal(res.status, status, `header: ${header}`);
  }
});
