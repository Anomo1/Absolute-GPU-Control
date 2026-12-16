// Loads the extension in Chromium and opens local pages that try every road to the GPU.
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

/** Runs inside a page: which roads to the GPU are open? */
async function probeGpu() {
  const answer = (worker) => new Promise((resolve) => {
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = () => resolve("error");
    setTimeout(resolve, 4000, "timeout");
  });
  const workerCode = `
    const gl = !!new OffscreenCanvas(8, 8).getContext("webgl");
    (async () => postMessage({ gl, gpu: !!(await navigator.gpu?.requestAdapter()) }))()`;
  const blobWorker = (code) => {
    const url = URL.createObjectURL(new Blob([code]));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    return worker;
  };
  const get = (type, root = window) => !!root.document.createElement("canvas").getContext(type);
  const blank = document.body.appendChild(document.createElement("iframe"));
  const open = {
    webgl: get("webgl"),
    webgl2: get("webgl2"),
    "experimental-webgl": get("experimental-webgl"),
    "webgl as String object": get(new String("webgl")),
    OffscreenCanvas: !!new OffscreenCanvas(8, 8).getContext("webgl"),
    WebGPU: !!(await navigator.gpu?.requestAdapter()),
    "borrowed from a blank iframe": get("webgl", blank.contentWindow),
  };
  const inBlob = await answer(blobWorker(workerCode));
  open["WebGL in a blob worker"] = inBlob.gl !== false;
  open["WebGPU in a blob worker"] = inBlob.gpu !== false;
  const canvas = document.createElement("canvas");
  if (canvas.transferControlToOffscreen) {
    const worker = new Worker("/canvas-worker.js");
    const offscreen = canvas.transferControlToOffscreen();
    worker.postMessage(offscreen, [offscreen]);
    open["canvas handed to a worker"] = (await answer(worker)) !== false;
  } else open["canvas handed to a worker"] = false;
  blank.remove();
  return open;
}

const SCENE = `
  const canvas = document.body.appendChild(document.createElement("canvas"));
  const gl = canvas.getContext("webgl");
  window.gl = gl; window.drawn = 0;
  (function frame() { if (gl) { gl.clearColor(Math.random(), 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    window.drawn++; requestAnimationFrame(frame); })();`;

const PAGES = {
  "/": "<h1>probe</h1>",
  "/scene": `<input id="typed"><script>${SCENE}</script>`,
  "/scene-late": `<input id="typed"><script>${SCENE}</script>`,
  "/game": `<script>window.firstTry = !!document.createElement("canvas").getContext("webgl")</script>`,
};

export async function launch(extension, profile) {
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://x");
    if (url.pathname === "/canvas-worker.js") {
      response.setHeader("content-type", "text/javascript");
      return response.end(`onmessage = ({ data }) => postMessage(!!data.getContext("webgl"))`);
    }
    response.setHeader("content-type", "text/html");
    if (url.pathname === "/slow") {
      response.write("<!doctype html><title>t</title><body>");
      return setTimeout(() => response.end("done"), 5000);
    }
    const embed = url.searchParams.get("embed");
    response.end(`<!doctype html><title>t</title><body>${
      embed ? `<iframe src="${embed}"></iframe>` : (PAGES[url.pathname] ?? "")}`);
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const site = (host, path = "/") => `http://${host}:${port}${path}`;
  const secure = ["a.test", "www.a.test", "sub.a.test", "b.test", "game.test"].map((host) => site(host, ""));

  profile ??= await mkdtemp(join(tmpdir(), "agc-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
    viewport: { width: 1000, height: 700 },
    args: [
      `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
      "--host-resolver-rules=MAP *.test 127.0.0.1, MAP router 127.0.0.1",
      `--unsafely-treat-insecure-origin-as-secure=${secure.join(",")}`,
      "--enable-gpu", "--enable-unsafe-webgpu", "--enable-unsafe-swiftshader",
      ...(process.platform === "win32" ? ["--use-angle=d3d11"] : []),
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const errors = [];
  context.on("weberror", (error) => errors.push(String(error.error())));
  context.on("console", (message) => message.type() === "error" && errors.push(message.text()));

  return {
    context, worker, site, errors, profile,
    id: new URL(worker.url()).host,
    probe: (frame) => frame.evaluate(probeGpu),
    async open(url) {
      const page = await context.newPage();
      await page.goto(url);
      return page;
    },
    async close({ keepProfile = false } = {}) {
      await context.close();
      server.closeAllConnections();
      server.close();
      if (!keepProfile) await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    },
  };
}

export const openRoads = (result) => Object.keys(result).filter((road) => result[road]);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
