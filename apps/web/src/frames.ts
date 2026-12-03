import { advance } from '@react-three/fiber';

/**
 * Wait until the 3D view has drawn the latest state.
 *
 * Browsers pause animation frames while the page is hidden: a background tab, a minimised window, or one
 * covered by another app (often the Claude app, while Claude works in Clausto). Then React gets a turn to
 * apply the change and the view is drawn by hand, so pictures and videos still come out.
 */
export function nextFrame(): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden) return drawByHand();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    requestAnimationFrame(finish);
    // some systems stop frames without reporting the page as hidden
    setTimeout(() => {
      if (!done) void drawByHand().then(finish);
    }, 250);
  });
}

function drawByHand(): Promise<void> {
  return new Promise((resolve) => {
    // a message (unlike a timer) is not slowed down in a hidden page; React applies store changes before it
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      advance(performance.now());
      resolve();
    };
    ch.port2.postMessage(null);
  });
}
