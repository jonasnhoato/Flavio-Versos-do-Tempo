import { build } from "esbuild";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Exercise the real CRUD routes against a disposable development-only fixture.
// Clerk identity and author ownership are stubbed only inside this test bundle.
if (process.env.NODE_ENV === "production") throw new Error("Development-only test.");

const directory = await mkdtemp(join(tmpdir(), "poem-crud-"));
try {
  const result = await build({
    stdin: {
      resolveDir: resolve("artifacts/api-server"),
      contents: `
        import assert from 'node:assert/strict';
        import { randomUUID, createHash } from 'node:crypto';
        import express from 'express';
        import { db, pool, poemsTable } from '@workspace/db';
        import { asc, eq } from 'drizzle-orm';
        import router from './src/routes/poems';

        const app = express();
        app.use(express.json());
        app.use((req, res, next) => { req.log = { error() {} }; next(); });
        app.use('/api', router);
        const server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        const base = 'http://127.0.0.1:' + server.address().port + '/api';
        const snapshot = async () => createHash('sha256').update(JSON.stringify(
          await db.select().from(poemsTable).orderBy(asc(poemsTable.id))
        )).digest('hex');
        const before = await snapshot();
        let fixture;

        try {
          [fixture] = await db.insert(poemsTable).values({
            title: 'CRUD regression ' + randomUUID(),
            content: 'Original test content.',
            position: 1000000,
            viewCount: 3,
          }).returning();

          const send = (method, path, { user, author, body } = {}) => fetch(base + path, {
            method,
            headers: {
              ...(body ? { 'content-type': 'application/json' } : {}),
              ...(user ? { 'x-test-user': user } : {}),
              ...(author ? { 'x-test-author': author } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
          const path = '/poems/' + fixture.id;

          assert.equal((await send('PATCH', path, { body: { title: 'No session', content: 'Denied.' } })).status, 401);
          assert.equal((await send('PATCH', path, {
            user: 'reader', author: 'no', body: { title: 'Not the author', content: 'Denied.' },
          })).status, 403);

          const updatedResponse = await send('PATCH', path, {
            user: 'author', author: 'yes',
            body: { title: 'Updated title', content: 'Updated text.\\nWith line breaks.' },
          });
          assert.equal(updatedResponse.status, 200);
          const updated = await updatedResponse.json();
          assert.equal(updated.title, 'Updated title');
          assert.equal(updated.content, 'Updated text.\\nWith line breaks.');
          assert.equal(updated.viewCount, 3, 'editing preserves view count');
          assert.equal(updated.position, fixture.position, 'editing preserves position');
          assert.equal(new Date(updated.createdAt).toISOString(), fixture.createdAt.toISOString(), 'editing preserves publication date');

          assert.equal((await send('DELETE', path)).status, 401);
          assert.equal((await send('DELETE', path, { user: 'reader', author: 'no' })).status, 403);
          assert.equal((await send('DELETE', '/poems/2147483647', { user: 'author', author: 'yes' })).status, 404);
          assert.equal((await send('DELETE', path, { user: 'author', author: 'yes' })).status, 204);
          assert.equal((await send('GET', path)).status, 404, 'deleted text is no longer available');

          console.log('PASS: only the authenticated author can edit or delete; edits retain other fields and deletion removes the record.');
        } finally {
          if (fixture) await db.delete(poemsTable).where(eq(poemsTable.id, fixture.id));
          assert.equal(await snapshot(), before, 'all pre-existing records remain unchanged');
          console.log('PASS: isolated fixture removed; all pre-existing texts and counters are unchanged.');
          await new Promise(resolve => server.close(resolve));
          await pool.end();
        }
      `,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    write: false,
    plugins: [{
      name: "isolated-editor-identity",
      setup(builder) {
        builder.onResolve({ filter: /^@clerk\/express$/ }, () => ({
          path: "clerk-auth-fixture",
          namespace: "clerk-test",
        }));
        builder.onLoad({ filter: /.*/, namespace: "clerk-test" }, () => ({
          contents: `export function getAuth(req) { return { userId: req.get('x-test-user') || null }; }`,
          loader: "js",
        }));

        builder.onResolve({ filter: /author-access$/ }, () => ({
          path: "author-access-fixture",
          namespace: "author-test",
        }));
        builder.onLoad({ filter: /.*/, namespace: "author-test" }, () => ({
          contents: `export async function isAuthor(req) { return req.get('x-test-author') === 'yes'; }`,
          loader: "js",
        }));
      },
    }],
  });

  const file = join(directory, "test.mjs");
  await writeFile(file, result.outputFiles[0].contents);
  const run = spawnSync(process.execPath, [file], { encoding: "utf8", env: process.env });
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  if (run.status !== 0) process.exitCode = 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
