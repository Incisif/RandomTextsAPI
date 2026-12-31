import * as admin from "firebase-admin";

/** Correct on the first try, then missed, for each character. */
type KeyCounts = Record<string, [number, number]>;

export interface Session {
  date: number;
  lesson: number;
  speed: number;
  accuracy: number;
  seconds: number;
  keys: KeyCounts;
  game: boolean;
}

export interface Progress {
  stars: Record<string, number>;
  open: number;
  from: number;
  fromDate: number;
  sessions: Session[];
}

export const EMPTY_PROGRESS: Progress = {
  stars: {},
  open: 0,
  from: 0,
  fromDate: 0,
  sessions: [],
};

const MAX_LESSON = 999;
const MAX_KEYS = 150;
const ONE_DAY = 24 * 60 * 60 * 1000;
// Must match MAX_SESSIONS in Fastype.
const MAX_SESSIONS = 1500;
// A Firestore document can't exceed 1 MiB.
const MAX_SESSIONS_BYTES = 900000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isInteger = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

const isDate = (value: unknown): value is number =>
  isInteger(value, 0, Date.now() + ONE_DAY);

const isPositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const parseKeys = (input: unknown): KeyCounts | null => {
  if (!isObject(input)) return null;
  const entries = Object.entries(input);
  if (entries.length > MAX_KEYS) return null;
  const isValid = entries.every(
    ([char, counts]) =>
      char.length <= 2 &&
      Array.isArray(counts) &&
      counts.length === 2 &&
      counts.every((count) => isInteger(count, 0, 100000))
  );
  return isValid ? (Object.fromEntries(entries) as KeyCounts) : null;
};

const parseSession = (input: unknown): Session | null => {
  if (!isObject(input)) return null;
  const { date, lesson, speed, accuracy, seconds, game } = input;
  const keys = parseKeys(input.keys);
  if (
    !keys ||
    !isDate(date) ||
    // -1 is a practice on the weakest keys.
    !isInteger(lesson, -1, MAX_LESSON) ||
    !isPositive(speed) ||
    !isPositive(accuracy) ||
    accuracy > 100 ||
    !isPositive(seconds) ||
    typeof game !== "boolean"
  ) {
    return null;
  }
  return { date, lesson, speed, accuracy, seconds, keys, game };
};

/**
 * Validates the progress sent by a client. Returns only the known fields, or
 * null when the content is invalid. An invalid session is skipped: it must not
 * block the others.
 */
export const parseProgress = (input: unknown): Progress | null => {
  if (!isObject(input)) return null;
  const { stars, open, from, fromDate, sessions } = input;
  if (
    !isObject(stars) ||
    !Object.entries(stars).every(
      ([lesson, count]) =>
        /^\d{1,3}$/.test(lesson) && isInteger(count, 1, 3)
    ) ||
    !isInteger(open, 0, MAX_LESSON) ||
    !isInteger(from, 0, MAX_LESSON) ||
    !isDate(fromDate) ||
    !Array.isArray(sessions) ||
    sessions.length > MAX_SESSIONS
  ) {
    return null;
  }
  return {
    stars: stars as Record<string, number>,
    open,
    from,
    fromDate,
    sessions: sessions
      .map(parseSession)
      .filter((session): session is Session => session !== null),
  };
};

/**
 * Merges what a device sends with what the account already has. Nothing is
 * lost when two devices are used in turn: best stars, all the sessions.
 */
export const mergeProgress = (stored: Progress, sent: Progress): Progress => {
  const stars = { ...stored.stars };
  Object.entries(sent.stars).forEach(([lesson, count]) => {
    stars[lesson] = Math.max(stars[lesson] ?? 0, count);
  });
  const latest = sent.fromDate >= stored.fromDate ? sent : stored;
  const sessions = new Map<string, Session>();
  [...stored.sessions, ...sent.sessions].forEach((session) =>
    sessions.set(`${session.date}:${session.lesson}`, session)
  );
  return {
    stars,
    open: Math.max(stored.open, sent.open),
    from: latest.from,
    fromDate: latest.fromDate,
    sessions: [...sessions.values()]
      .sort((a, b) => a.date - b.date)
      .slice(-MAX_SESSIONS),
  };
};

// The sessions are stored as text: as Firestore fields, each of their numbers
// would be indexed, and a document can't have more than 40,000 index entries.
const toDocument = ({ sessions, ...rest }: Progress) => {
  let kept = sessions;
  let text = JSON.stringify(kept);
  while (Buffer.byteLength(text) > MAX_SESSIONS_BYTES) {
    kept = kept.slice(Math.ceil(kept.length / 10));
    text = JSON.stringify(kept);
  }
  return { ...rest, sessions: text };
};

const fromDocument = (data?: admin.firestore.DocumentData): Progress =>
  data
    ? {
      stars: data.stars,
      open: data.open,
      from: data.from,
      fromDate: data.fromDate,
      sessions: JSON.parse(data.sessions),
    }
    : EMPTY_PROGRESS;

/** One document per user, whose ID is the Firebase Auth uid. */
export const progressRef = (db: admin.firestore.Firestore, uid: string) =>
  db.collection("progress").doc(uid);

export const readProgress = async (
  db: admin.firestore.Firestore,
  uid: string
): Promise<Progress> =>
  fromDocument((await progressRef(db, uid).get()).data());

export const addProgress = (
  db: admin.firestore.Firestore,
  uid: string,
  sent: Progress
): Promise<void> =>
  // In a transaction: two devices may write at the same time.
  db.runTransaction(async (transaction) => {
    const ref = progressRef(db, uid);
    const stored = fromDocument((await transaction.get(ref)).data());
    transaction.set(ref, toDocument(mergeProgress(stored, sent)));
  });
