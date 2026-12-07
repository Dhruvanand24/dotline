/* DOTLINE — generates Random-mode courses off the main thread so play never stutters. */
/* global importScripts */
importScripts('config.js?v=17', 'physics.js?v=17', 'generator.js?v=17', 'levels.js?v=17');
self.onmessage = (e) => {
  const spec = e.data;
  try {
    self.postMessage({ spec, course: self.DL.Generator.generate(spec, self.DL.CONFIG) });
  } catch (err) {
    self.postMessage({ spec, error: String(err && err.message || err) });
  }
};
