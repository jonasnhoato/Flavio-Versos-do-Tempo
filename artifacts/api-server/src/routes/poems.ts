import crypto from "node:crypto";
import { Router, type IRouter, type RequestHandler } from "express";
import { asc, eq, sql } from "drizzle-orm";
import { db, poemsTable, poemViewsTable, withDbRetry, type PoemRecord } from "@workspace/db";
import { getAuth } from "@clerk/express";
import { isAuthor } from "../lib/author-access";
import {
  ListPoemsResponse, CreatePoemBody, CreatePoemResponse,
  GetPoemParams, GetPoemResponse, UpdatePoemBody, UpdatePoemParams,
  UpdatePoemResponse, DeletePoemParams, ReorderPoemsBody,
  ReorderPoemsResponse, GetBlogInfoResponse,
  RecordPoemViewParams, RecordPoemViewBody, RecordPoemViewResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

const AUDIO_CACHE_MAX = 40;
const audioCache = new Map<string, Buffer>();
const audioInFlight = new Map<string, Promise<Buffer>>();

function splitTtsChunks(title: string, content: string, maxLen = 180): string[] {
  const chunks: string[] = [];
  const t = title.trim();
  if (t) chunks.push(t.endsWith(".") || t.endsWith("!") || t.endsWith("?") ? t : `${t}.`);
  const paragraphs = content.replace(/\r\n/g, "\n").split(/\n+/).map((p) => p.trim()).filter(Boolean);
  for (const para of paragraphs) {
    if (para.length <= maxLen) {
      chunks.push(para);
      continue;
    }
    const sentences = para.match(/[^.!?;:…]+[.!?;:…]*\s*/g) ?? [para];
    let buf = "";
    for (const raw of sentences) {
      const s = raw.trim();
      if (!s) continue;
      if (buf && buf.length + 1 + s.length <= maxLen) {
        buf += ` ${s}`;
      } else {
        if (buf) chunks.push(buf);
        if (s.length <= maxLen) {
          buf = s;
        } else {
          const words = s.split(/\s+/);
          let wBuf = "";
          for (const w of words) {
            if (wBuf && wBuf.length + 1 + w.length > maxLen) {
              chunks.push(wBuf);
              wBuf = w;
            } else {
              wBuf = wBuf ? `${wBuf} ${w}` : w;
            }
          }
          buf = wBuf;
        }
      }
    }
    if (buf) chunks.push(buf);
  }
  return chunks.slice(0, 120);
}

function stripId3v2(buf: Buffer): Buffer {
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    return buf.subarray(Math.min(buf.length, 10 + size));
  }
  return buf;
}

async function fetchTtsChunk(text: string): Promise<Buffer> {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=pt-BR&client=tw-ob&q=${encodeURIComponent(text)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        Referer: "https://translate.google.com/",
      },
    });
    if (resp.ok) {
      const ab = await resp.arrayBuffer();
      if (ab.byteLength > 0) return stripId3v2(Buffer.from(ab));
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Falha ao sintetizar trecho de áudio.");
}

async function buildPoemAudioMp3(title: string, content: string): Promise<Buffer> {
  const chunks = splitTtsChunks(title, content);
  if (!chunks.length) throw new Error("Texto vazio.");
  const results = new Array<Buffer>(chunks.length);
  let nextIdx = 0;
  const worker = async () => {
    while (true) {
      const i = nextIdx++;
      if (i >= chunks.length) break;
      results[i] = await fetchTtsChunk(chunks[i]);
    }
  };
  const concurrency = Math.min(3, chunks.length);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return Buffer.concat(results);
}

async function getCachedPoemAudio(poem: PoemRecord): Promise<Buffer> {
  const hash = crypto.createHash("sha256").update(`${poem.title}\n${poem.content}`).digest("hex").slice(0, 16);
  const key = `${poem.id}:${hash}`;
  const hit = audioCache.get(key);
  if (hit) {
    audioCache.delete(key);
    audioCache.set(key, hit);
    return hit;
  }
  const pending = audioInFlight.get(key);
  if (pending) return pending;
  const task = buildPoemAudioMp3(poem.title, poem.content)
    .then((buf) => {
      audioCache.set(key, buf);
      if (audioCache.size > AUDIO_CACHE_MAX) {
        const oldest = audioCache.keys().next().value;
        if (oldest) audioCache.delete(oldest);
      }
      return buf;
    })
    .finally(() => {
      audioInFlight.delete(key);
    });
  audioInFlight.set(key, task);
  return task;
}
const serialized = (poem: PoemRecord) => ({ ...poem, createdAt: poem.createdAt.toISOString() });
const POEMS_CACHE_TTL_MS = 2 * 60_000;
const USE_POEMS_CACHE = process.env.NODE_ENV === "production";
let poemsCache: { data: PoemRecord[]; expiresAt: number } | null = null;
let poemsInFlight: Promise<PoemRecord[]> | null = null;

function invalidatePoemsCache() {
  poemsCache = null;
}

const ordered = async (): Promise<PoemRecord[]> => {
  if (USE_POEMS_CACHE && poemsCache && Date.now() < poemsCache.expiresAt) {
    return poemsCache.data;
  }
  if (USE_POEMS_CACHE && poemsInFlight) return poemsInFlight;
  const task = withDbRetry(() =>
    db.select().from(poemsTable).orderBy(asc(poemsTable.position), asc(poemsTable.id)),
  ).then((rows) => {
    if (USE_POEMS_CACHE) {
      poemsCache = { data: rows, expiresAt: Date.now() + POEMS_CACHE_TTL_MS };
    }
    return rows;
  });
  if (!USE_POEMS_CACHE) return task;
  poemsInFlight = task.finally(() => {
    poemsInFlight = null;
  });
  return poemsInFlight;
};
const requireEditor: RequestHandler = async (req, res, next) => {
  if (!getAuth(req).userId) {
    res.status(401).json({ error: "Entre na conta do autor para alterar poemas." });
    return;
  }
  try {
    if (!await isAuthor(req)) {
      res.status(403).json({ error: "Esta conta não tem autorização de autor." });
      return;
    }
  } catch {
    req.log.error("Não foi possível verificar a autorização do autor.");
    res.status(503).json({ error: "Não foi possível verificar o acesso. Tente novamente." });
    return;
  }
  if (!req.is("application/json") && req.method !== "DELETE") {
    res.status(415).json({ error: "Envie JSON." });
    return;
  }
  const origin = req.get("origin");
  const expectedHost = req.get("x-forwarded-host") ?? req.get("host");
  if (origin) {
    try {
      if (new URL(origin).host !== expectedHost) throw new Error("origin");
    } catch {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }
  }
  next();
};

router.get("/poems", async (_req, res): Promise<void> => {
  res.json(ListPoemsResponse.parse((await ordered()).map(serialized)));
});
router.get("/blog-info", async (req, res): Promise<void> => {
  let canEdit: boolean;
  try { canEdit = await isAuthor(req); }
  catch {
    req.log.error("Não foi possível verificar a autorização do autor.");
    res.status(503).json({ error: "Não foi possível verificar o acesso. Tente novamente." });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  const poems = await ordered();
  const dates = new Map<string, number>();
  for (const poem of poems) {
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(poem.createdAt);
    dates.set(date, (dates.get(date) ?? 0) + 1);
  }
  res.json(GetBlogInfoResponse.parse({
    total: poems.length, canEdit,
    archive: [...dates].sort(([a], [b]) => b.localeCompare(a)).map(([date, count]) => ({ date, count })),
  }));
});
router.post("/poems", requireEditor, async (req, res): Promise<void> => {
  const parsed = CreatePoemBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.title.trim() || !parsed.data.content.trim()) {
    res.status(400).json({ error: "Preencha o título e o poema." }); return;
  }
  const poem = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(180241)`);
    await tx.update(poemsTable).set({ position: sql`${poemsTable.position} + 1` });
    const [created] = await tx.insert(poemsTable).values({
      title: parsed.data.title.trim(), content: parsed.data.content.trim(), position: 0,
    }).returning();
    return created;
  });
  invalidatePoemsCache();
  res.status(201).json(CreatePoemResponse.parse(serialized(poem)));
});
router.put("/poems/reorder", requireEditor, async (req, res): Promise<void> => {
  const parsed = ReorderPoemsBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Ordem inválida." }); return; }
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(180241)`);
    const existing = await tx.select({ id: poemsTable.id }).from(poemsTable);
    const ids = parsed.data.ids;
    if (new Set(ids).size !== ids.length || existing.length !== ids.length ||
      existing.some((p) => !ids.includes(p.id))) return null;
    for (const [position, id] of ids.entries()) {
      await tx.update(poemsTable).set({ position }).where(eq(poemsTable.id, id));
    }
    return tx.select().from(poemsTable).orderBy(asc(poemsTable.position));
  });
  if (!result) { res.status(409).json({ error: "A lista mudou. Atualize a página e tente novamente." }); return; }
  invalidatePoemsCache();
  res.json(ReorderPoemsResponse.parse(result.map(serialized)));
});
router.get("/poems/:id/audio", async (req, res): Promise<void> => {
  const params = GetPoemParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Identificador inválido." }); return; }
  const [poem] = await db.select().from(poemsTable).where(eq(poemsTable.id, params.data.id));
  if (!poem) { res.status(404).json({ error: "Poema não encontrado." }); return; }
  try {
    const mp3 = await getCachedPoemAudio(poem);
    const total = mp3.length;
    res.set("Content-Type", "audio/mpeg");
    res.set("Accept-Ranges", "bytes");
    res.set("Cache-Control", "public, max-age=86400");
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
        if (start >= total || start > end) {
          res.status(416).set("Content-Range", `bytes */${total}`).end();
          return;
        }
        const slice = mp3.subarray(start, end + 1);
        res.status(206);
        res.set("Content-Range", `bytes ${start}-${end}/${total}`);
        res.set("Content-Length", String(slice.length));
        res.end(slice);
        return;
      }
    }
    res.set("Content-Length", String(total));
    res.end(mp3);
  } catch (err) {
    req.log.error({ err }, "Não foi possível gerar o áudio do poema.");
    res.status(502).json({ error: "Não foi possível gerar o áudio agora. Tente novamente." });
  }
});
router.get("/poems/:id", async (req, res): Promise<void> => {
  const params = GetPoemParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Identificador inválido." }); return; }
  if (USE_POEMS_CACHE && poemsCache && Date.now() < poemsCache.expiresAt) {
    const cached = poemsCache.data.find((p) => p.id === params.data.id);
    if (cached) {
      res.json(GetPoemResponse.parse(serialized(cached)));
      return;
    }
  }
  const [poem] = await withDbRetry(() =>
    db.select().from(poemsTable).where(eq(poemsTable.id, params.data.id)),
  );
  if (!poem) { res.status(404).json({ error: "Poema não encontrado." }); return; }
  res.json(GetPoemResponse.parse(serialized(poem)));
});
router.post("/poems/:id/views", async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  if (!req.is("application/json")) {
    res.status(415).json({ error: "Envie JSON." }); return;
  }
  const origin = req.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== (req.get("x-forwarded-host") ?? req.get("host"))) throw new Error("origin");
    } catch {
      res.status(403).json({ error: "Origem não autorizada." }); return;
    }
  }
  const params = RecordPoemViewParams.safeParse(req.params);
  const parsed = RecordPoemViewBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Visualização inválida." }); return;
  }
  const [poem] = await db.select().from(poemsTable).where(eq(poemsTable.id, params.data.id));
  if (!poem) { res.status(404).json({ error: "Poema não encontrado." }); return; }
  try {
    if (await isAuthor(req)) {
      res.json(RecordPoemViewResponse.parse({ viewCount: poem.viewCount })); return;
    }
  } catch {
    // Never count a visit when the signed-in author's identity cannot be checked.
    req.log.error("Não foi possível verificar o autor para registrar a visualização.");
    res.status(503).json({ error: "Não foi possível registrar a visualização. Tente novamente." }); return;
  }
  const result = await db.transaction(async (tx) => {
    // Lock the poem so a concurrent deletion cannot invalidate the receipt.
    const [current] = await tx.select().from(poemsTable)
      .where(eq(poemsTable.id, params.data.id)).for("update");
    if (!current) return null;
    const receipt = await tx.insert(poemViewsTable).values({
      requestId: parsed.data.requestId, poemId: current.id,
    }).onConflictDoNothing().returning({ requestId: poemViewsTable.requestId });
    if (!receipt.length) return { viewCount: current.viewCount };
    const [updated] = await tx.update(poemsTable).set({
      viewCount: sql`${poemsTable.viewCount} + 1`,
    }).where(eq(poemsTable.id, current.id)).returning({ viewCount: poemsTable.viewCount });
    return updated;
  });
  if (!result) { res.status(404).json({ error: "Poema não encontrado." }); return; }
  if (poemsCache) {
    poemsCache = {
      ...poemsCache,
      data: poemsCache.data.map((p) => (p.id === params.data.id ? { ...p, viewCount: result.viewCount } : p)),
    };
  }
  res.json(RecordPoemViewResponse.parse(result));
});
router.patch("/poems/:id", requireEditor, async (req, res): Promise<void> => {
  const params = UpdatePoemParams.safeParse(req.params);
  const parsed = UpdatePoemBody.safeParse(req.body);
  if (!params.success || !parsed.success || !parsed.data.title.trim() || !parsed.data.content.trim()) {
    res.status(400).json({ error: "Preencha o título e o poema." }); return;
  }
  const [poem] = await db.update(poemsTable).set({
    title: parsed.data.title.trim(), content: parsed.data.content.trim(), isExample: false,
  }).where(eq(poemsTable.id, params.data.id)).returning();
  if (!poem) { res.status(404).json({ error: "Poema não encontrado." }); return; }
  invalidatePoemsCache();
  res.json(UpdatePoemResponse.parse(serialized(poem)));
});
router.delete("/poems/:id", requireEditor, async (req, res): Promise<void> => {
  const params = DeletePoemParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Identificador inválido." }); return; }
  const deleted = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(180241)`);
    return tx.delete(poemsTable).where(eq(poemsTable.id, params.data.id)).returning();
  });
  if (!deleted.length) { res.status(404).json({ error: "Poema não encontrado." }); return; }
  invalidatePoemsCache();
  res.sendStatus(204);
});
export default router;