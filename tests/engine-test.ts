import { existsSync, mkdirSync, writeFileSync, renameSync, unlinkSync, utimesSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openEngineDb, vecLiteral, VECTOR_SQL_TYPE } from "../lib/engine/db";
import { addDrive, listDrives, removeDrive, setDriveEnabled } from "../lib/engine/drives";
import { MockEmbedder, mockEmbed, queryPrompt } from "../lib/engine/embedder";
import { decodeWav, extractFile } from "../lib/engine/extract";
import { EngineHost } from "../lib/engine/host";
import { Indexer } from "../lib/engine/indexer";
import { listIndexedFolder } from "../lib/engine/list-path";
import { hybridSearch, hintKind, isInvoiceLike } from "../lib/engine/search";
import { createFileMapAdapter, createNodeAdapter } from "../lib/engine/fs-access";
import { classifyKind, isMpegTs, isScreenshotName } from "../lib/files/kinds";
import type { EngineEvent } from "../lib/engine/types";

process.env.FLOODLIGHT_EMBED = "0";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function makeWav(seconds = 0.4, rate = 16000): Uint8Array {
  const samples = Math.floor(seconds * rate);
  const dataSize = samples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples; i++) {
    const s = Math.sin((2 * Math.PI * 440 * i) / rate);
    buf.writeInt16LE(Math.round(s * 16000), 44 + i * 2);
  }
  return new Uint8Array(buf);
}

function makePdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  const body = `%PDF-1.1
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${stream.length} >> stream
${stream}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF
`;
  return Buffer.from(body);
}

function png1x1(): Buffer {
  return Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
    "hex"
  );
}

assert(isScreenshotName("Screenshot 2024-01-01.png"), "screenshot name");
assert(classifyKind("Screenshot.png", "png", false) === "screenshot", "classify screenshot");
assert(classifyKind("notes.ts", "ts", false) === "code", "ts is code");
const tsPacket = new Uint8Array(188 * 3);
tsPacket[0] = 0x47;
tsPacket[188] = 0x47;
tsPacket[376] = 0x47;
assert(isMpegTs(tsPacket), "mpeg-ts sniff");
assert(classifyKind("capture.ts", "ts", false, tsPacket) === "video", "ts sniff video");

const wav = decodeWav(makeWav());
assert(wav && wav.samples.length > 100, "wav decode");
assert(wav!.sampleRate === 16000, "wav rate");

assert(hintKind("in a video of the cat") === "video", "kind hint");
assert(isInvoiceLike("invoice 2024"), "invoice-like");

async function testIndexStatusDuringModelLoad() {
  const embedder = new MockEmbedder();
  embedder.load = (progress) => {
    progress?.({ phase: "model", status: "loading", percent: 100, file: null });
    return new Promise<void>(() => {});
  };
  const host = new EngineHost({ mode: "memory", embedder });
  try {
    const desktop = await host.addDrive("/status/Desktop");
    const documents = await host.addDrive("/status/Documents");
    const disabled = await host.addDrive("/status/Disabled");
    await host.setDriveEnabled(disabled.id, false);
    await host.db!.query(
      `INSERT INTO files (drive_id, path, kind, state) VALUES
         ($1, '/status/Desktop/photo.png', 'image', 'done'),
         ($1, '/status/Desktop/movie.mov', 'video', 'failed'),
         ($2, '/status/Documents/notes.pdf', 'pdf', 'done'),
         ($3, '/status/Disabled/movie.mov', 'video', 'failed')`,
      [desktop.id, documents.id, disabled.id]
    );
    const status = await host.status();
    assert(status.filesIndexed === 2, "model preparation preserves the saved indexed count");
    assert(status.filesPending === 0 && status.filesFailed === 1, "persisted failures are separate from pending files");
    assert(status.drives.find((d) => d.driveId === desktop.id)?.state === "waiting",
      "enabled drive with a video retry shows model preparation");
    assert(status.drives.find((d) => d.driveId === documents.id)?.state === "done",
      "fully indexed drive does not show model preparation");
    assert(status.drives.find((d) => d.driveId === disabled.id)?.state !== "waiting",
      "disabled drive does not show model preparation");
  } finally {
    await host.close();
  }
}

async function testQueuedDriveShowsWaiting() {
  const rootA = join(tmpdir(), `floodlight-queue-a-${Date.now()}`);
  const rootB = join(tmpdir(), `floodlight-queue-b-${Date.now()}`);
  mkdirSync(rootA, { recursive: true });
  mkdirSync(rootB, { recursive: true });
  writeFileSync(join(rootA, "alpha.txt"), "alpha");
  writeFileSync(join(rootB, "bravo.txt"), "bravo");
  const db = await openEngineDb({ mode: "memory" });
  try {
    const driveA = await addDrive(db, rootA, { label: "Alpha" });
    const driveB = await addDrive(db, rootB, { label: "Bravo" });
    const events: EngineEvent[] = [];
    const indexer = new Indexer(db, {
      adapter: await createNodeAdapter(),
      embedder: new MockEmbedder(),
      onEvent: (event) => events.push(event),
    });
    await indexer.run();
    const firstB = events.find((event) => event.phase === "index" && event.mountId === driveB.id);
    assert(firstB?.phase === "index" && firstB.state === "waiting", "queued drive emits waiting first");
    const aDoneAt = events.findIndex(
      (event) => event.phase === "index" && event.mountId === driveA.id && event.state === "done"
    );
    const bWaitAt = events.findIndex(
      (event) => event.phase === "index" && event.mountId === driveB.id && event.state === "waiting"
    );
    const bCrawlAt = events.findIndex(
      (event) => event.phase === "index" && event.mountId === driveB.id && event.state === "crawling"
    );
    assert(bWaitAt >= 0 && aDoneAt >= 0 && bWaitAt < aDoneAt, "second drive waits while the first indexes");
    assert(bCrawlAt > aDoneAt, "second drive crawls after the first finishes");
  } finally {
    rmSync(rootA, { recursive: true, force: true });
    rmSync(rootB, { recursive: true, force: true });
    await db.close();
  }

  const host = new EngineHost({ mode: "memory", embedder: new MockEmbedder() });
  try {
    const first = await host.addDrive("/queued/First", { label: "First" });
    const second = await host.addDrive("/queued/Second", { label: "Second" });
    const status = await host.status();
    assert(
      status.drives.find((d) => d.driveId === first.id)?.state === "waiting",
      "added folder shows a waiting ring"
    );
    assert(
      status.drives.find((d) => d.driveId === second.id)?.state === "waiting",
      "second added folder shows a waiting ring"
    );
  } finally {
    await host.close();
  }
}

async function testVideoDecoderAdapter() {
  const root = "Videos";
  const path = `${root}/capture.mov`;
  const files = new Map([["capture.mov", new File([], "capture.mov")]]);
  const adapter = createFileMapAdapter(files, root);
  const embedder = new MockEmbedder();
  let textCalls = 0;
  embedder.embedText = async (text) => {
    textCalls += 1;
    return mockEmbed(text);
  };
  const extracted = await extractFile({
    ...adapter,
    async videoClips(requested) {
      assert(requested === path, "video decoder receives the original path");
      assert((await adapter.getFile!(requested)).name === "capture.mov", "browser can pass a File to its decoder");
      return [{ start: 8, end: 11, frames: [png1x1()] }];
    },
  }, { path, name: "capture.mov", kind: "video" }, embedder);
  const name = extracted.segments.find((segment) => segment.kind === "name");
  assert(name?.body?.includes("capture.mov") && name.embedding === null, "filenames remain searchable without a vector");
  assert(textCalls === 0, "video indexing skips filename inference");
  const clip = extracted.segments.find((segment) => segment.kind === "clip");
  assert(extracted.state === "done", "video indexes through the platform decoder");
  assert(clip?.loc === 8 && clip.locEnd === 11 && clip.embedding, "video gets a timestamped embedding");
}

async function testModalityRanking() {
  const db = await openEngineDb({ mode: "memory" });
  try {
    const drive = await addDrive(db, "/ranking-fixtures");
    const embedder = new MockEmbedder();
    embedder.mock = false;
    const queryVector = new Float32Array(768);
    queryVector[0] = 1;
    embedder.embedQuery = async () => queryVector;

    async function addMedia(name: string, modality: "image" | "video", cosine: number) {
      const file = await db.query<{ id: number }>(
        "INSERT INTO files (drive_id, path, kind, state) VALUES ($1, $2, $3, 'done') RETURNING id",
        [drive.id, `/ranking-fixtures/${name}`, modality]
      );
      const vector = new Float32Array(768);
      vector[0] = cosine;
      vector[1] = Math.sqrt(1 - cosine ** 2);
      await db.query(
        `INSERT INTO segments (file_id, kind, modality, embedding)
         VALUES ($1, $2, $3, $4::${VECTOR_SQL_TYPE})`,
        [file.rows[0].id, modality === "video" ? "clip" : "image", modality, vecLiteral(vector)]
      );
    }

    const basketball = [0.664, 0.664, 0.664, 0.638, 0.631, 0.628, 0.626, 0.620, 0.620, 0.615, 0.592, 0.557];
    for (const [i, cosine] of basketball.entries()) {
      await addMedia(`basketball/photo-${i}.jpg`, "image", cosine);
    }
    const jerseys = await hybridSearch(db, embedder, { query: "player 9", pathPrefix: "/ranking-fixtures/basketball" });
    assert(jerseys.map((hit) => hit.name).join(",") === "photo-0.jpg,photo-1.jpg,photo-2.jpg",
      "a small basketball index returns the three matching photos even when their scores tie");
    await db.exec("DELETE FROM files");

    await addMedia("unrelated.mov", "video", 0.58);
    const smallIndex = await hybridSearch(db, embedder, { query: "stadium" });
    assert(smallIndex.length === 0, "small index rejects a weak cosine without a stable baseline");

    await addMedia("strong-match.mov", "video", 0.74);
    const smallIndexMatch = await hybridSearch(db, embedder, { query: "stadium" });
    assert(smallIndexMatch[0]?.name === "strong-match.mov", "small index keeps strong video matches");

    for (let i = 0; i < 20; i++) {
      await addMedia(`photo-${i}.png`, "image", 0.8 + i % 3 * 0.01);
      await addMedia(`movie-${i}.mov`, "video", 0.56 + i % 3 * 0.01);
    }
    const mixed = await hybridSearch(db, embedder, { query: "stadium" });
    assert(mixed.length === 1 && mixed[0].name === "strong-match.mov",
      "modality baselines keep consistently high-scoring images from burying a standout video");

    // A folder full of similar media can hide good matches against its own baseline.
    const folder = "/ranking-fixtures/team";
    const similar = [0.740, 0.737, 0.731, 0.700, 0.700, 0.700, 0.693, 0.692, 0.690, 0.686, 0.662, 0.642];
    for (const [i, cosine] of similar.entries()) {
      await addMedia(`team/player-${i}.mov`, "video", cosine);
    }
    const scopedTeam = await hybridSearch(db, embedder, { query: "stadium", pathPrefix: folder, limit: 1 });
    assert(scopedTeam.length === 1 && scopedTeam[0].path === `${folder}/player-0.mov`,
      "folder scope retains a global semantic match and applies its limit after filtering");

    const otherDrive = await addDrive(db, "/other-fixtures");
    const scoped = await hybridSearch(db, embedder, { query: "strong-match.mov", driveId: otherDrive.id });
    assert(scoped.length === 0, "filename fallback respects drive scope");
  } finally {
    await db.close();
  }
}

async function main() {
  await testIndexStatusDuringModelLoad();
  await testQueuedDriveShowsWaiting();
  await testVideoDecoderAdapter();
  await testModalityRanking();
  const db = await openEngineDb({ mode: "memory" });
  const a = await addDrive(db, "/tmp/photos", { label: "Photos", special: "pictures" });
  assert(a.id > 0, "drive id");
  assert(a.tree.startsWith("d."), "drive tree");
  const listed = await listDrives(db);
  assert(listed.length === 1, "one drive");
  await setDriveEnabled(db, a.id, false);
  assert((await listDrives(db))[0].enabled === false, "disabled");
  await setDriveEnabled(db, a.id, true);
  assert(await removeDrive(db, a.id), "removed");
  assert((await listDrives(db)).length === 0, "empty drives");

  const root = join(tmpdir(), `floodlight-engine-${Date.now()}`);
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "invoice-2024.txt"), "Invoice 2024 total due 1200");
  writeFileSync(join(root, "sunset.png"), png1x1());
  writeFileSync(join(root, "Screenshot 1.png"), png1x1());
  writeFileSync(join(root, "docs", "invoice.pdf"), makePdf("Invoice 12345"));
  writeFileSync(join(root, "tone.wav"), makeWav());

  const db2 = await openEngineDb({ mode: "memory" });
  const drive = await addDrive(db2, root, { label: "Test" });
  const adapter = await createNodeAdapter();
  const embedder = new MockEmbedder();
  const indexer = new Indexer(db2, { adapter, embedder });
  await indexer.run(drive.id);

  const stale = await openEngineDb({ mode: "memory" });
  const temp = await addDrive(stale, root, { label: "Gone" });
  const goneId = temp.id;
  await removeDrive(stale, goneId);
  const goneIndexer = new Indexer(stale, { adapter, embedder });
  await goneIndexer.run(goneId);
  await stale.close();

  const files = await db2.query<{ n: string }>("SELECT count(*)::text AS n FROM files");
  assert(Number(files.rows[0].n) >= 4, `indexed files, got ${files.rows[0].n}`);
  const segs = await db2.query<{ n: string }>("SELECT count(*)::text AS n FROM segments");
  assert(Number(segs.rows[0].n) >= 4, "segments exist");

  const movie = await db2.query<{ id: number }>(
    "INSERT INTO files (drive_id, path, kind, state) VALUES ($1, $2, 'video', 'done') RETURNING id",
    [drive.id, join(root, "Capture.mov")]
  );
  const stadium = mockEmbed(queryPrompt("stadium"));
  await db2.query(
    `INSERT INTO segments (file_id, kind, modality, loc, embedding)
     VALUES ($1, 'clip', 'video', 16, $2::${VECTOR_SQL_TYPE})`,
    [movie.rows[0].id, vecLiteral(stadium)]
  );
  const restartedEmbedder = new MockEmbedder();
  restartedEmbedder.mock = false;
  const stadiumHits = await hybridSearch(db2, restartedEmbedder, { query: "stadium" });
  assert(stadiumHits[0]?.name === "Capture.mov", "stored video is searchable after restart");
  assert(stadiumHits[0].loc === 16, "video result retains the match timestamp");
  const fallbackHits = await hybridSearch(db2, embedder, { query: "stadium" });
  assert(fallbackHits.length === 0, "mock query vectors do not rank a semantic index");

  const invoiceHits = await hybridSearch(db2, embedder, { query: "invoice 2024", limit: 10 });
  assert(invoiceHits.length >= 1, "invoice search");
  assert(
    /invoice/i.test(invoiceHits[0].name) || /invoice/i.test(invoiceHits[0].path),
    "invoice ranks first"
  );

  const sunset = await hybridSearch(db2, embedder, { query: "sunset", limit: 5 });
  assert(sunset.length >= 1 && sunset[0].name.includes("sunset"), "sunset ranks first");

  const shot = await hybridSearch(db2, embedder, { query: "screenshot of the desk", limit: 5 });
  assert(shot.length >= 1, "screenshot hint returns something");

  const docsPrefix = join(root, "docs");
  const scoped = await hybridSearch(db2, embedder, {
    query: "invoice",
    limit: 10,
    pathPrefix: docsPrefix,
  });
  assert(scoped.length >= 1, "scoped search hits");
  assert(
    scoped.every((h) => h.path.replace(/\\/g, "/").includes("/docs/")),
    "path prefix keeps search in folder"
  );
  const kids = await listIndexedFolder(db2, root);
  assert(
    kids.some((e) => e.isDirectory && e.name === "docs"),
    "indexed listing includes child folder"
  );

  const qvec = mockEmbed(queryPrompt("invoice"));
  assert(qvec.length === 768, "768-d");
  let n = 0;
  for (let i = 0; i < qvec.length; i++) n += qvec[i] * qvec[i];
  assert(Math.abs(n - 1) < 0.02, "l2 normalized");

  const mapped = new File([new Uint8Array(png1x1())], "cat-on-a-windowsill.jpg", {
    type: "image/jpeg",
  });
  const fileMap = new Map<string, File>([["Photos/cat-on-a-windowsill.jpg", mapped]]);
  const mapAdapter = createFileMapAdapter(fileMap, "floodlight-media");
  const top = await mapAdapter.list("floodlight-media");
  assert(top.some((e) => e.name === "Photos" && e.isDirectory), "file map lists Photos");
  const photos = await mapAdapter.list("floodlight-media/Photos");
  assert(
    photos.some((e) => e.name === "cat-on-a-windowsill.jpg" && !e.isDirectory),
    "file map lists jpeg"
  );
  const bytes = await mapAdapter.read("floodlight-media/Photos/cat-on-a-windowsill.jpg");
  assert(bytes.bytes.length > 0, "file map reads bytes");

  const mediaRoot = "/tmp/floodlight-media";
  if (existsSync(mediaRoot)) {
    const db3 = await openEngineDb({ mode: "memory" });
    const mediaDrive = await addDrive(db3, mediaRoot, { label: "Media" });
    const mediaIndexer = new Indexer(db3, { adapter, embedder });
    await mediaIndexer.run(mediaDrive.id);
    const catHits = await hybridSearch(db3, embedder, { query: "cat", limit: 10 });
    assert(
      catHits.some((h) => /cat/i.test(h.name) || /cat/i.test(h.path)),
      "real media search cat"
    );
    const sunsetHits = await hybridSearch(db3, embedder, { query: "sunset", limit: 10 });
    assert(
      sunsetHits.some((h) => /sunset/i.test(h.name)),
      "real media search sunset"
    );
    const vacationHits = await hybridSearch(db3, embedder, { query: "vacation", limit: 10 });
    assert(
      vacationHits.some((h) => /vacation/i.test(h.name)),
      "real media search vacation"
    );
    await db3.close();
  }

  const addedPath = join(root, "newnote.txt");
  const renamedPath = join(root, "movednote.txt");
  const lookup = (query: string) => hybridSearch(db2, embedder, { query });
  writeFileSync(addedPath, "firsttopic");
  await indexer.run(drive.id, false);
  assert((await lookup("firsttopic"))[0]?.name === "newnote.txt", "rescan indexes new files");
  const now = Date.now() / 1000;
  utimesSync(addedPath, now, now);
  await indexer.run(drive.id, false);
  writeFileSync(addedPath, "otherwords");
  utimesSync(addedPath, now, now + 0.25);
  await indexer.run(drive.id, false);
  assert((await lookup("firsttopic")).length === 0 && (await lookup("otherwords"))[0]?.name === "newnote.txt",
    "a same-size edit less than a second later refreshes search");
  renameSync(addedPath, renamedPath);
  await indexer.run(drive.id, false);
  assert((await lookup("otherwords"))[0]?.name === "movednote.txt" && (await lookup("newnote")).length === 0,
    "renaming a file refreshes its searchable path and keeps its content");
  unlinkSync(renamedPath);
  await indexer.run(drive.id, false);
  assert((await lookup("otherwords")).length === 0, "removed files disappear from the index");

  rmSync(root, { recursive: true, force: true });
  await db.close();
  await db2.close();
  console.log("engine tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
