// Used by the "everywhere else" setting. A frame from another site may sit inside a
// site that has its own rule. Only the background worker can tell, so it decides there.
{
  const ancestors = location.ancestorOrigins;
  if (ancestors.length && ancestors[ancestors.length - 1] !== self.origin) {
    globalThis[Symbol.for("absolute-gpu-control")].skipStart = true;
  }
}
