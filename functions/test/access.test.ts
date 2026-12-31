import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import { AddressInfo } from "node:net";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Firestore } from "firebase-admin/firestore";
import createApp from "../src/server";

type Doc = Record<string, any>;

const TOKENS: Record<string, Doc> = {
  alice: { uid: "alice-uid", email: "alice@example.com" },
  bob: { uid: "bob-uid", email: "bob@example.com" },
  ghost: { uid: "ghost-uid", email: "ghost@example.com" },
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
let progress: Record<string, Doc>;
let updates: Doc[];
let authUpdates: { uid: string; data: Doc }[];
let authDeleted: string[];
let failNextAdd: boolean;
let server: Server;
let baseUrl: string;

const progressDoc = (uid: string) => ({
  get: async () => ({ data: () => progress[uid] }),
  set: (data: Doc) => void (progress[uid] = data),
  delete: async () => void delete progress[uid],
});

// Only what the routes use of Firestore; nothing reaches the network.
const db = {
  runTransaction: (run: (transaction: unknown) => Promise<void>) =>
    run({
      get: (ref: ReturnType<typeof progressDoc>) => ref.get(),
      set: (ref: ReturnType<typeof progressDoc>, data: Doc) => ref.set(data),
    }),
  collection: (name: string) => name === "progress" ? { doc: progressDoc } : ({
    where: (field: string, _op: string, value: unknown) => ({
      get: async () => {
        const docs = users
          .filter((user) => user[field] === value)
          .map((user) => ({
            data: () => user,
            ref: {
              update: async (data: Doc) => void updates.push(data),
              delete: async () => {
                users = users.filter((other) => other !== user);
              },
            },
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
      delete: async () => {
        users = users.filter((user) => `${user.uid}-doc` !== id);
      },
    }),
    add: async (data: Doc) => {
      if (failNextAdd) throw new Error("Firestore is down");
      users.push(data);
      return { id: "new-doc" };
    },
  }),
} as unknown as Firestore;

before(async () => {
  initializeApp({ projectId: "test-project" });
  const auth = getAuth() as any;
  auth.verifyIdToken = async (token: string) => {
    if (!TOKENS[token]) throw new Error("invalid token");
    return TOKENS[token];
  };
  auth.createUser = async () => ({ uid: "standard-uid" });
  auth.deleteUser = async (uid: string) => {
    if (uid === "ghost-uid") {
      throw Object.assign(new Error(), { code: "auth/user-not-found" });
    }
    authDeleted.push(uid);
  };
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
  progress = {};
  updates = [];
  authUpdates = [];
  authDeleted = [];
  failNextAdd = false;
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
  ["GET", "/user/progress/alice-uid"],
  ["PUT", "/user/progress/alice-uid", { stars: {} }],
  ["DELETE", "/user/account/alice-uid"],
];

for (const [method, path, body] of protectedRoutes) {
  test(`${method} ${path}: 401 without a valid Bearer token`, async () => {
    for (const header of [undefined, "alice", "Bearer", "Bearer forged"]) {
      const res = await call(method, path, header, body);
      assert.equal(res.status, 401, `header: ${header}`);
    }
    assert.equal(updates.length, 0);
    assert.deepEqual(progress, {});
  });

  test(`${method} ${path}: 403 with another user's token`, async () => {
    const res = await call(method, path, "Bearer bob", body);
    assert.equal(res.status, 403);
    assert.equal(updates.length, 0);
    assert.deepEqual(progress, {});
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
      FieldValue.arrayUnion(STATS)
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

const SESSION = {
  date: 1767225600000,
  lesson: 0,
  speed: 30,
  accuracy: 97,
  seconds: 20,
  keys: { f: [9, 1], " ": [4, 0] },
  game: false,
};
const PROGRESS = {
  stars: { 0: 2 },
  open: 1,
  from: 0,
  fromDate: 0,
  sessions: [SESSION],
};

const putProgress = (body: unknown) =>
  call("PUT", "/user/progress/alice-uid", "Bearer alice", body);
const getProgress = async () => {
  const res = await call("GET", "/user/progress/alice-uid", "Bearer alice");
  assert.equal(res.status, 200);
  return res.json();
};

test("progress: empty before the first lesson", async () => {
  assert.deepEqual(await getProgress(), {
    stars: {},
    open: 0,
    from: 0,
    fromDate: 0,
    sessions: [],
  });
});

test("progress: stores known fields only", async () => {
  const sent = {
    ...PROGRESS,
    role: "admin",
    sessions: [{ ...SESSION, role: "admin" }],
  };
  assert.equal((await putProgress(sent)).status, 200);
  assert.deepEqual(await getProgress(), PROGRESS);
});

test("progress: two devices add up, nothing is erased", async () => {
  const later = { ...SESSION, date: SESSION.date + 1000, lesson: 1 };
  await putProgress({ ...PROGRESS, stars: { 0: 3, 1: 1 }, open: 2, sessions: [later] });
  await putProgress({ ...PROGRESS, stars: { 0: 1, 4: 2 }, from: 4, fromDate: 5 });
  await putProgress({ ...PROGRESS, stars: {}, open: 0, sessions: [SESSION] });
  assert.deepEqual(await getProgress(), {
    stars: { 0: 3, 1: 1, 4: 2 },
    open: 2,
    from: 4,
    fromDate: 5,
    sessions: [SESSION, later],
  });
});

test("progress: an invalid session doesn't block the others", async () => {
  const invalid = [
    null,
    { ...SESSION, date: Date.now() + 1e10 },
    { ...SESSION, lesson: -2 },
    { ...SESSION, accuracy: 101 },
    { ...SESSION, speed: "30" },
    { ...SESSION, game: undefined },
    { ...SESSION, keys: { f: [1] } },
    { ...SESSION, keys: { word: [1, 0] } },
  ];
  const res = await putProgress({ ...PROGRESS, sessions: [...invalid, SESSION] });
  assert.equal(res.status, 200);
  assert.deepEqual((await getProgress()).sessions, [SESSION]);
});

test("progress: 400 for invalid content", async () => {
  const invalid: unknown[] = [
    {},
    [],
    { ...PROGRESS, stars: { 0: 4 } },
    { ...PROGRESS, stars: { role: 1 } },
    { ...PROGRESS, open: -1 },
    { ...PROGRESS, from: 1.5 },
    { ...PROGRESS, fromDate: null },
    { ...PROGRESS, sessions: "none" },
  ];
  for (const body of invalid) {
    assert.equal((await putProgress(body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(progress, {});
});

test("progress: the document stays under the Firestore limit", async () => {
  const keys = Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => [String.fromCharCode(200 + i), [99, 9]])
  );
  for (let part = 0; part < 5; part++) {
    const sessions = Array.from({ length: 300 }, (_, i) => ({
      ...SESSION,
      date: SESSION.date + part * 300 + i,
      keys,
    }));
    assert.equal((await putProgress({ ...PROGRESS, sessions })).status, 200);
  }
  assert.ok(Buffer.byteLength(progress["alice-uid"].sessions) <= 900000);
  const { sessions } = await getProgress();
  assert.equal(sessions[sessions.length - 1].date, SESSION.date + 1499);
});

test("deleteUser: also deletes the progress", async () => {
  await putProgress(PROGRESS);
  const res = await call(
    "DELETE",
    "/user/deleteUser/alice-uid-doc",
    "Bearer admin"
  );
  assert.equal(res.status, 200);
  assert.deepEqual(progress, {});
  assert.equal(users.length, 1);
  assert.deepEqual(authDeleted, ["alice-uid"]);
});

test("account: users delete everything about themselves, only", async () => {
  await putProgress(PROGRESS);
  progress["bob-uid"] = { stars: {} };
  const res = await call("DELETE", "/user/account/alice-uid", "Bearer alice");
  assert.equal(res.status, 204);
  assert.deepEqual(Object.keys(progress), ["bob-uid"]);
  assert.deepEqual(users.map((user) => user.uid), ["bob-uid"]);
  assert.deepEqual(authDeleted, ["alice-uid"]);
});

test("account: succeeds when the Auth account is already gone", async () => {
  const res = await call("DELETE", "/user/account/ghost-uid", "Bearer ghost");
  assert.equal(res.status, 204);
});

const signUp = (changes: Doc = {}) =>
  call("POST", "/user/createUser", undefined, {
    email: "standard@example.com",
    firstName: "Stan",
    lastName: "Dard",
    password: "test-password",
    signInMethod: "standard",
    ...changes,
  });

test("createUser standard: 400 for invalid fields", async () => {
  const cases: Doc[] = [
    { email: "not-an-email" },
    { email: { evil: true } },
    { email: `${"a".repeat(250)}@example.com` },
    { firstName: " " },
    { lastName: "x".repeat(101) },
    { password: "short" },
    { password: 12345678 },
    { profilePictureUrl: "http://example.com/a.png" },
    { signInMethod: "other" },
  ];
  for (const changes of cases) {
    const res = await signUp(changes);
    assert.equal(res.status, 400, JSON.stringify(changes));
  }
  assert.equal(users.length, 2);
});

test("createUser standard: no orphan account, no internal message", async () => {
  failNextAdd = true;
  const res = await signUp();
  assert.equal(res.status, 500);
  assert.equal(await res.text(), "Sign-up failed");
  assert.deepEqual(authDeleted, ["standard-uid"]);
});

// Last: the counter lives as long as the app.
test("createUser: 429 past the limit, even with a forged address", async () => {
  let status = 0;
  for (let i = 0; i < 45 && status !== 429; i += 1) {
    const res = await fetch(`${baseUrl}/user/createUser`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": `10.0.0.${i}, 203.0.113.7`,
      },
      body: JSON.stringify({
        ...googleUser,
        signInMethod: "standard",
        email: "alice@example.com",
        password: "test-password",
      }),
    });
    status = res.status;
    if (status === 429) {
      assert.equal(i, 40);
      assert.ok(Number(res.headers.get("retry-after")) > 0);
    }
  }
  assert.equal(status, 429);
});
