'use strict';

importScripts('pes.js');

self.onmessage = ({ data }) => {
  try {
    const design = Pes.read(new Uint8Array(data));
    self.postMessage({ design });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};

self.postMessage({ ready: true });
