import YaneuraOu from './engine.mjs';

const binary = Uint8Array.from(atob('__WASM__'), char => char.charCodeAt(0));
const binaryUrl = URL.createObjectURL(new Blob([binary], {type: 'application/wasm'}));
(async () => {
  try {
    const engine = await YaneuraOu({ locateFile: () => binaryUrl });
    URL.revokeObjectURL(binaryUrl);
    engine.addMessageListener(line => postMessage({line}));
    self.onmessage = async ({data}) => {
      try {
        for (const command of data) await engine.postMessage(command);
      } catch (error) {
        postMessage({error: String(error)});
      }
    };
    postMessage({booted: true});
  } catch (error) {
    postMessage({error: String(error)});
  }
})();
