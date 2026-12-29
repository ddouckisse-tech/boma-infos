import assert from "node:assert/strict";
import { test } from "node:test";
import { decodePhoto, encodePhoto, uploadWidths } from "../lib/prepare-upload";

test("l’envoi inclut exactement une pleine résolution, même entre deux tailles", () => {
  for (const width of [123, 240, 319, 958, 960, 1281, 1920, 4032, 8192]) {
    const sizes = uploadWidths(width);
    assert.equal(sizes.at(-1), width);
    assert.equal(new Set(sizes).size, sizes.length);
    assert.ok(sizes.every((w) => w <= width));
    assert.ok(sizes.length <= 10);
  }
  assert.deepEqual(uploadWidths(4032), [240, 320, 640, 960, 1280, 1920, 4032]);
});

const source = { width: 3024, height: 4032 } as ImageBitmap;

/** Some browsers return PNG when WebP encoding is unavailable. */
function fakeCanvas(mode: "webp" | "png" | "failure" = "webp") {
  const encodes: [string, number][] = [];
  const draws: unknown[][] = [];
  const context = {
    imageSmoothingQuality: "low",
    drawImage: (...args: unknown[]) => draws.push(args),
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    toBlob(callback: BlobCallback, mime: string, quality: number) {
      encodes.push([mime, quality]);
      const type = mime === "image/webp" && mode === "png" ? "image/png" : mime;
      callback(mode === "failure" ? null : new Blob(["photo"], { type }));
    },
  } as unknown as HTMLCanvasElement;
  return { canvas, draws, context, encodes };
}

test("aucun agrandissement ni recadrage des portraits, toile libérée après encodage", async () => {
  const { canvas, draws, context, encodes } = fakeCanvas();
  for (const w of [960, 3024, 5000]) {
    await encodePhoto(source, w, "image/jpeg", canvas);
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
  }
  assert.deepEqual(draws, [
    [source, 0, 0, 960, 1280],
    [source, 0, 0, 3024, 4032],
    [source, 0, 0, 3024, 4032],
  ]);
  assert.equal(context.imageSmoothingQuality, "high");
  assert.deepEqual(encodes, [
    ["image/webp", 0.94],
    ["image/webp", 0.97],
    ["image/webp", 0.97],
  ]);
});

test("une image PNG conserve sa transparence et le format sans perte en pleine taille", async () => {
  const { canvas, encodes } = fakeCanvas();
  const result = await encodePhoto(source, source.width, "image/png", canvas);
  assert.equal(result.format, "png");
  assert.deepEqual(encodes, [["image/png", 0.97]]);
});

test("sans encodeur WebP, le format déclaré correspond toujours au fichier produit", async () => {
  for (const input of ["image/jpeg", "image/png", "image/webp", "image/avif"]) {
    const { canvas } = fakeCanvas("png");
    const result = await encodePhoto(source, 640, input, canvas);
    assert.equal(result.format, input === "image/jpeg" ? "jpeg" : "png");
    assert.equal(result.blob.type, `image/${result.format}`);
  }
});

test("les erreurs de format ou d’encodage sont signalées sans dégrader la résolution", async () => {
  await assert.rejects(decodePhoto({ type: "image/svg+xml" } as File), /JPEG/);
  const { canvas } = fakeCanvas("failure");
  await assert.rejects(
    encodePhoto(source, 3024, "image/jpeg", canvas),
    /résolution/
  );
  assert.equal(canvas.width, 0);
  assert.equal(canvas.height, 0);
});

test("l’import bloque au-dessus de 5 Mo avant tout décodage", async () => {
  await assert.rejects(
    decodePhoto({ size: 5 * 1024 * 1024 + 1, type: "image/jpeg" } as File),
    /5 Mo/
  );
});

test("une conversion trop lourde est réessayée sans modifier les dimensions", async () => {
  const { canvas } = fakeCanvas();
  const limit = 5 * 1024 * 1024;
  let calls = 0;
  canvas.toBlob = (callback, mime) => {
    calls++;
    callback({ type: mime, size: calls === 1 ? limit + 1 : limit } as Blob);
  };
  const result = await encodePhoto(source, source.width, "image/jpeg", canvas);
  assert.equal(result.blob.size, limit);
  assert.equal(result.w, source.width);
  assert.equal(calls, 2);
});

test("si le PNG ignore la compression, une version proportionnelle passe sous 5 Mo", async () => {
  const { canvas, draws } = fakeCanvas("png");
  canvas.toBlob = (callback) => {
    callback({
      type: "image/png",
      size: canvas.width === source.width ? 6 * 1024 * 1024 : 4 * 1024 * 1024,
    } as Blob);
  };
  const result = await encodePhoto(source, source.width, "image/png", canvas);
  assert.ok(result.w < source.width && result.w > 1920);
  assert.equal(result.h, Math.round((result.w * source.height) / source.width));
  assert.equal(result.format, "png");
  assert.equal(result.blob.size, 4 * 1024 * 1024);
  assert.deepEqual(draws.at(-1), [source, 0, 0, result.w, result.h]);
});
