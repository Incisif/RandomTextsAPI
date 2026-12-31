// Met la collection « texts » de Firestore dans le même état que texts.json.
//   npm run texts                  montre ce qui changerait, sans rien écrire
//   npm run texts -- --envoyer     sauvegarde la base, puis envoie
// Utilise la connexion de `firebase login`, aucune clé à garder.
const fs = require("fs");
const path = require("path");
const { errorsOf } = require("./rules");
const texts = require("./texts.json");

const TOOLS = path.join(__dirname, "../functions/node_modules/firebase-tools/lib");
const PROJECT = "text-hub-api";
const DOCUMENTS = `projects/${PROJECT}/databases/(default)/documents`;
const FIELDS = ["title", "content", "difficulty", "language"];

const connect = async () => {
  const auth = require(path.join(TOOLS, "auth"));
  const { requireAuth } = require(path.join(TOOLS, "requireAuth"));
  const { Client } = require(path.join(TOOLS, "apiv2"));
  const options = { project: PROJECT, cwd: process.cwd() };
  auth.setActiveAccount(options, auth.getGlobalDefaultAccount());
  await requireAuth(options);
  return new Client({ urlPrefix: "https://firestore.googleapis.com", apiVersion: "v1", auth: true });
};

const readAll = async (client) => {
  const documents = [];
  let pageToken;
  do {
    const queryParams = { pageSize: 300, ...(pageToken && { pageToken }) };
    const { body } = await client.get(`/${DOCUMENTS}/texts`, { queryParams });
    documents.push(...(body.documents || []));
    pageToken = body.nextPageToken;
  } while (pageToken);
  return documents;
};

const idOf = (document) => document.name.split("/").pop();
const valueOf = (document, field) => document.fields?.[field]?.stringValue;

const main = async () => {
  const wrong = texts.filter((text) => errorsOf(text).length);
  if (wrong.length) throw new Error(`Textes à corriger : ${wrong.map(({ id }) => id).join(", ")}`);

  const client = await connect();
  const current = await readAll(client);
  const byId = new Map(current.map((document) => [idOf(document), document]));
  const ids = new Set(texts.map(({ id }) => id));
  const added = texts.filter(({ id }) => !byId.has(id));
  const changed = texts.filter(
    (text) => byId.has(text.id) && FIELDS.some((field) => valueOf(byId.get(text.id), field) !== text[field])
  );
  const removed = current.filter((document) => !ids.has(idOf(document)));

  console.log(`Dans la base : ${current.length} textes. Dans le fichier : ${texts.length}.`);
  added.forEach(({ difficulty, title }) => console.log(`  + ${difficulty} ${title}`));
  changed.forEach(({ difficulty, title }) => console.log(`  ~ ${difficulty} ${title}`));
  removed.forEach((document) =>
    console.log(`  - ${valueOf(document, "difficulty")?.trim()} ${valueOf(document, "title")?.trim()}`)
  );
  if (!added.length && !changed.length && !removed.length) return console.log("Rien à changer.");
  if (!process.argv.includes("--envoyer")) return console.log("Simulation : rien n'a été écrit.");

  const folder = path.join(__dirname, "backups");
  fs.mkdirSync(folder, { recursive: true });
  const backup = path.join(folder, `${new Date().toISOString().replace(/:/g, "-")}.json`);
  fs.writeFileSync(backup, JSON.stringify(current, null, 2));
  console.log(`Sauvegarde : ${backup}`);

  // Un seul envoi : tout passe, ou rien ne change.
  await client.post(`/${DOCUMENTS}:commit`, {
    writes: [
      ...[...added, ...changed].map((text) => ({
        update: {
          name: `${DOCUMENTS}/texts/${text.id}`,
          fields: Object.fromEntries(FIELDS.map((field) => [field, { stringValue: text[field] }])),
        },
      })),
      ...removed.map(({ name, updateTime }) => ({ delete: name, currentDocument: { updateTime } })),
    ],
  });
  console.log("Envoyé.");
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
