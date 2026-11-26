// One-off empirical test: does react-dom@18.3.1 createRoot().render() remove
// pre-existing children (#boot-splash) inside the container (#root)?
import { JSDOM } from "jsdom";
import path from "path";
import { pathToFileURL } from "url";

const dom = new JSDOM(`<!doctype html><html><body><div id="root"><div id="boot-splash"><div id="boot-err">err</div></div></div></body></html>`, { pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
Object.defineProperty(global, "navigator", { value: dom.window.navigator, configurable: true });
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.Text = dom.window.Text;
global.DocumentFragment = dom.window.DocumentFragment;
global.requestAnimationFrame = dom.window.requestAnimationFrame?.bind(dom.window);
global.cancelAnimationFrame = dom.window.cancelAnimationFrame?.bind(dom.window);
global.MutationObserver = dom.window.MutationObserver;

const vendorDir = pathToFileURL(path.join(process.cwd(), "public/vendor/")).href;
const { createElement } = await import(new URL("react.mjs", vendorDir).href);
const { createRoot } = await import(new URL("react-dom-client.mjs", vendorDir).href);

const rootEl = document.getElementById("root");
const root = createRoot(rootEl);
root.render(createElement("div", null, "APP CONTENT"));
await new Promise((r) => setTimeout(r, 200));

const splash = document.getElementById("boot-splash");
console.log("after first render:");
console.log("  root.childElementCount =", rootEl.childElementCount);
console.log("  #boot-splash still in DOM =", splash !== null);
console.log("  #boot-splash parent =", splash ? splash.parentNode?.id || String(splash.parentNode) : "REMOVED");
console.log("  root.innerHTML =", JSON.stringify(rootEl.innerHTML.slice(0, 120)));
