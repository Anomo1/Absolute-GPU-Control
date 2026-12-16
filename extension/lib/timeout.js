/** A page with an open alert() or a frozen script may never answer, so nothing waits for it forever. */
export function withTimeout(promise, ms = 1000) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(reject, ms, new Error("The page did not answer."));
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
