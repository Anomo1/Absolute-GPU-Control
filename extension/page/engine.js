/**
 * Runs inside the page, before the page's own scripts. Does nothing until
 * start() or set() is called.
 *
 * Blocking copies a computer that has no usable GPU: getContext("webgl") gives
 * null and requestAdapter() finds no adapter. Sites are already tested against
 * that, so most show their own fallback instead of crashing.
 *
 * This is a comfort tool, not a security wall: a page that wants to find and
 * undo it can.
 */
(() => {
  const KEY = Symbol.for("absolute-gpu-control");
  if (globalThis[KEY]) return;

  // Self-contained on purpose: its source is also placed in front of blob workers.
  function createEngine(scope) {
    const KEY = Symbol.for("absolute-gpu-control");
    const GPU_CONTEXTS = new Set(["webgl", "webgl2", "experimental-webgl", "webgpu"]);
    const DRAW_CALLS = [
      "clear", "clearBufferfv", "drawArrays", "drawElements",
      "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements",
    ];

    let setting = "allow";
    let frameTime = 0;
    let stopped = 0;
    let frames = 0;
    let changedWhileOpen = false;

    const blocking = () => setting === "block";

    // A Proxy keeps the name, length and "[native code]" text of the original.
    function wrap(target, name, trap) {
      const property = target && Object.getOwnPropertyDescriptor(target, name);
      if (typeof property?.value !== "function") return;
      Object.defineProperty(target, name, { ...property, value: new Proxy(property.value, trap) });
    }

    function once(install) {
      let done = false;
      return () => {
        if (!done) install();
        done = true;
      };
    }

    // ---- Block -------------------------------------------------------------

    const installBlocker = once(() => {
      const getContext = {
        apply(native, canvas, args) {
          if (!blocking() || !args.length) return Reflect.apply(native, canvas, args);
          const type = `${args[0]}`;
          if (!GPU_CONTEXTS.has(type)) return Reflect.apply(native, canvas, [type, ...args.slice(1)]);
          stopped++;
          if (type !== "webgpu" && canvas instanceof (scope.HTMLCanvasElement ?? Array)) {
            canvas.dispatchEvent(new scope.WebGLContextEvent("webglcontextcreationerror", {
              cancelable: true,
              statusMessage: "Blocked by Absolute GPU Control",
            }));
          }
          return null;
        },
      };
      wrap(scope.HTMLCanvasElement?.prototype, "getContext", getContext);
      wrap(scope.OffscreenCanvas?.prototype, "getContext", getContext);

      wrap(scope.GPU?.prototype, "requestAdapter", {
        apply(native, gpu, args) {
          if (!blocking()) return Reflect.apply(native, gpu, args);
          stopped++;
          return Promise.resolve(null);
        },
      });

      // Contexts that already existed when Block was switched on end at their next draw.
      for (const type of [scope.WebGLRenderingContext, scope.WebGL2RenderingContext]) {
        for (const name of DRAW_CALLS) {
          wrap(type?.prototype, name, {
            apply(native, gl, args) {
              if (!blocking()) return Reflect.apply(native, gl, args);
              const extension = gl.getExtension("WEBGL_lose_context");
              if (extension) {
                stopped++;
                extension.loseContext();
              }
            },
          });
        }
      }
      wrap(scope.GPUQueue?.prototype, "submit", {
        apply(native, queue, args) {
          if (!blocking()) return Reflect.apply(native, queue, args);
          stopped++;
        },
      });
    });

    // Workers loaded from a URL are out of reach, so a canvas may not be handed to them.
    const canvasPrototype = scope.HTMLCanvasElement?.prototype;
    const handOver =
      canvasPrototype && Object.getOwnPropertyDescriptor(canvasPrototype, "transferControlToOffscreen");
    function allowHandOver(allowed) {
      if (!handOver) return;
      if (allowed) Object.defineProperty(canvasPrototype, "transferControlToOffscreen", handOver);
      else delete canvasPrototype.transferControlToOffscreen;
    }

    // ---- Limit -------------------------------------------------------------

    const installLimiter = once(() => {
      const nativeRequest = scope.requestAnimationFrame?.bind(scope);
      if (!nativeRequest) return;
      const later = scope.setTimeout.bind(scope);
      const waiting = new Map();
      let lastId = 2 ** 30; // far above the ids the browser hands out
      let nextFrame = 0;
      let armed = false;

      function arm() {
        if (armed) return;
        armed = true;
        const wait = nextFrame - scope.performance.now();
        // Sleep through long gaps instead of waking at every screen refresh.
        if (wait > 24) later(() => nativeRequest(tick), wait - 12);
        else nativeRequest(tick);
      }

      function tick(time) {
        armed = false;
        if (time < nextFrame - 1) return arm();
        // Steps from the planned time, so 60 on a 144 Hz screen averages 60 and not 48.
        nextFrame = Math.max(nextFrame + frameTime, time + frameTime / 2);
        frames++;
        for (const id of [...waiting.keys()]) {
          const callback = waiting.get(id);
          if (!callback) continue; // cancelled by an earlier callback in this frame
          waiting.delete(id);
          try {
            callback(time);
          } catch (error) {
            scope.reportError(error);
          }
        }
        if (waiting.size) arm();
      }

      for (const name of ["requestAnimationFrame", "webkitRequestAnimationFrame"]) {
        wrap(scope, name, {
          apply(native, self, args) {
            if (!frameTime || typeof args[0] !== "function") return Reflect.apply(native, self, args);
            waiting.set(++lastId, args[0]);
            arm();
            return lastId;
          },
        });
      }
      for (const name of ["cancelAnimationFrame", "webkitCancelAnimationFrame"]) {
        wrap(scope, name, {
          apply(native, self, args) {
            if (!waiting.delete(Number(args[0]))) return Reflect.apply(native, self, args);
          },
        });
      }
    });

    // ---- Workers made from a blob get the same engine in front of their code ----

    // The page sends its setting to its workers, they send back what they counted.
    const workerReports = new Map();
    let channel;
    let channelName;

    function openChannel(name, listen) {
      channelName = name;
      channel = new scope.BroadcastChannel(name);
      channel.onmessage = ({ data }) => listen(data);
    }

    function runInWorker(name, first) {
      const id = Math.random();
      let sent = "";
      openChannel(name, (data) => data.set && apply(data.set));
      apply(first);
      scope.setInterval(() => {
        const counts = `${stopped} ${frames}`;
        if (counts === sent) return;
        sent = counts;
        channel.postMessage({ id, stopped, frames });
      }, 250);
    }

    const installWorkers = once(() => {
      if (!scope.Worker || !scope.URL.createObjectURL) return;
      const blobs = new Map();
      const createUrl = scope.URL.createObjectURL.bind(scope.URL);
      const revokeUrl = scope.URL.revokeObjectURL.bind(scope.URL);
      wrap(scope.URL, "createObjectURL", {
        apply(native, self, args) {
          const url = Reflect.apply(native, self, args);
          if (args[0] instanceof scope.Blob) blobs.set(url, args[0]);
          return url;
        },
      });
      wrap(scope.URL, "revokeObjectURL", {
        apply(native, self, args) {
          blobs.delete(`${args[0]}`);
          return Reflect.apply(native, self, args);
        },
      });
      wrap(scope, "Worker", {
        construct(native, args, newTarget) {
          const source = args.length && setting !== "allow" && blobs.get(`${args[0]}`);
          if (!source) return Reflect.construct(native, args, newTarget);
          if (!channel) {
            openChannel(`agc-${Math.random()}`, (data) => data.id && workerReports.set(data.id, data));
          }
          const start = `(${createEngine})(globalThis).runInWorker("${channelName}", "${setting}");\n`;
          const url = createUrl(new scope.Blob([start, source], { type: "text/javascript" }));
          try {
            return Reflect.construct(native, [url, ...args.slice(1)], newTarget);
          } finally {
            revokeUrl(url);
          }
        },
      });
    });

    // ---- Blank frames: a page can borrow an untouched canvas from one at once ----

    const installFrames = once(() => {
      for (const name of ["contentWindow", "contentDocument"]) {
        const prototype = scope.HTMLIFrameElement?.prototype;
        const property = prototype && Object.getOwnPropertyDescriptor(prototype, name);
        if (!property) continue;
        const get = new Proxy(property.get, {
          apply(native, frame, args) {
            const value = Reflect.apply(native, frame, args);
            try {
              const inner = value?.defaultView ?? value; // throws for a frame from another site
              if (inner && setting !== "allow" && !inner[KEY]) {
                Object.defineProperty(inner, KEY, { value: createEngine(inner) });
                inner[KEY].set(setting);
              }
            } catch {
              // The background worker takes care of that frame.
            }
            return value;
          },
        });
        Object.defineProperty(prototype, name, { ...property, get });
      }
    });

    // ---- Control -----------------------------------------------------------

    function apply(next) {
      if (next !== setting && scope.document && scope.document.readyState !== "loading") {
        changedWhileOpen = true;
      }
      setting = next;
      frameTime = next.startsWith("limit-") ? 1000 / Number(next.slice(6)) : 0;
      if (next !== "allow") {
        installWorkers();
        installFrames();
      }
      if (blocking()) installBlocker();
      if (frameTime) installLimiter();
      allowHandOver(!blocking());
    }

    const engine = {
      /** Set by own-frames.js: leave this frame to the background worker. */
      skipStart: false,

      /** Called by the files in settings/ while the page starts. */
      start(next) {
        if (!engine.skipStart) engine.set(next);
      },

      /** Changes the setting, also on a page that is already running. */
      set(next) {
        apply(next);
        channel?.postMessage({ set: next }); // only the page sends: workers repeating it would never stop
        return engine.report();
      },

      runInWorker,

      report() {
        const all = [{ stopped, frames }, ...workerReports.values()];
        return {
          setting,
          changedWhileOpen,
          stopped: all.reduce((sum, counts) => sum + counts.stopped, 0),
          frames: Math.max(...all.map((counts) => counts.frames)),
        };
      },
    };
    return engine;
  }

  Object.defineProperty(globalThis, KEY, { value: createEngine(globalThis) });
})();
