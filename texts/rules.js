// Contrôle les textes de l'entraînement libre.
// Les règles sont expliquées dans fastype/docs/regles-textes.md.
const LENGTHS = { easy: [250, 300], medium: [400, 500], hard: [500, 750] };
const TYPABLE = /^[a-zA-Z0-9àâäçéèêëîïôöùûü .,;:!?'"()\/%€@+=-]+$/;

const count = (text, regex) => (text.match(regex) || []).length;

const easyErrors = (content) => {
  const words = content.split(" ");
  const errors = [];
  if (!/^[a-z ]+$/.test(content)) errors.push("seulement des lettres sans accent et des espaces");
  if (new Set(words).size !== words.length) errors.push("un mot est répété");
  if (words.some((word) => word.length < 3 || word.length > 10)) errors.push("mots de 3 à 10 lettres");
  if (new Set(content.replace(/ /g, "")).size < 15) errors.push("moins de 15 lettres différentes");
  return errors;
};

const sentenceErrors = (content) => {
  const errors = [];
  if (count(content, /[A-Z]/g) < 4) errors.push("moins de 4 majuscules");
  if (count(content, /[à-ü]/g) < 10) errors.push("moins de 10 accents");
  if (/[^ ][:;!?]/.test(content) || / [.,]/.test(content)) errors.push("espace mal placée avant un signe");
  if (!/[.!?]"?$/.test(content)) errors.push("pas de point final");
  return errors;
};

const mediumErrors = (content) => {
  const errors = sentenceErrors(content);
  const sentences = content.split(/[.!?]/).filter((part) => part.trim());
  const words = content.split(" ").filter((word) => /[a-zà-ü]/i.test(word));
  if (/[0-9"()\/%€@+=]/.test(content)) errors.push("ni chiffre ni symbole");
  if (!/[.]/.test(content) || !/,/.test(content) || !/[?!:;]/.test(content)) errors.push("ponctuation trop simple");
  if (words.length / sentences.length > 15) errors.push("phrases trop longues");
  return errors;
};

const hardErrors = (content) => {
  const errors = sentenceErrors(content);
  if (count(content, /[0-9]/g) < 3) errors.push("moins de 3 chiffres");
  if (new Set(content.match(/["():;\/%€@+=-]/g)).size < 2) errors.push("moins de 2 symboles différents");
  return errors;
};

const BY_LEVEL = { easy: easyErrors, medium: mediumErrors, hard: hardErrors };

/** Les règles que le texte ne suit pas. */
const errorsOf = ({ id, title, difficulty, language, content, sources }) => {
  if (!BY_LEVEL[difficulty]) return [`niveau inconnu : ${difficulty}`];
  const errors = BY_LEVEL[difficulty](content);
  const [min, max] = LENGTHS[difficulty];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) errors.push("identifiant invalide");
  if (!title || title !== title.trim() || title.length > 40) errors.push("titre vide ou trop long");
  if (language !== "fr") errors.push("langue inconnue");
  if (!TYPABLE.test(content)) errors.push("caractère absent du clavier");
  if (content !== content.trim() || content.includes("  ")) errors.push("espace en trop");
  if (content.length < min || content.length > max) errors.push(`longueur ${content.length}, attendue de ${min} à ${max}`);
  if (difficulty === "hard" && !(sources && sources.length)) errors.push("aucune source");
  return errors;
};

module.exports = { errorsOf };
