/* DOTLINE — generates Random-mode courses off the main thread so play never stutters. */
/* global importScripts */
importScripts('config.js?v=43', 'physics.js?v=43', 'generator.js?v=43', 'levels.js?v=43');
self.onmessage = (e) => {
  const spec = e.data;
  try {
    self.postMessage({ spec, course: self.DL.Generator.generate(spec, self.DL.CONFIG) });
  } catch (err) {
    self.postMessage({ spec, error: String(err && err.message || err) });
  }
};
