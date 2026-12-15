const feedback = document.querySelector("[role=status]");
// Copy an element's text; where the clipboard is refused, select it for the visitor to copy.
async function copyText(element, what, status = feedback) {
  try {
    await navigator.clipboard.writeText(element.textContent);
    status.textContent = `${what} copied`;
    return true;
  } catch {
    const details = element.closest("details");
    if (details) details.open = true;
    window.getSelection().selectAllChildren(element);
    status.textContent = `Copy the selected ${what.toLowerCase()} using your keyboard or context menu.`;
    return false;
  }
}
const promptText = document.querySelector("#prompt");
const commandText = document.querySelector("#command");
const wheelsUrl = new URL("wheels/", location.href).href;
promptText.textContent = promptText.textContent.replace("WHEELS_URL", wheelsUrl);
document.querySelector("#copy").onclick = () => copyText(promptText, "Prompt");
document.querySelector("#copy-command").onclick = () => copyText(commandText, "Command");

// The hero's main button: copy the agent setup prompt at once and say where to paste it.
const setupDialog = document.querySelector("#setup-dialog");
const setupPrompt = document.querySelector("#setup-prompt");
const setupTitle = document.querySelector("#setup-title");
const setupStatus = document.querySelector("#setup-status");
const pasteHint = setupStatus.textContent;
async function copySetupPrompt() {
  setupPrompt.textContent = promptText.textContent;
  try {
    await navigator.clipboard.writeText(setupPrompt.textContent);
    setupTitle.textContent = "Setup prompt copied";
    setupStatus.textContent = pasteHint;
  } catch {
    setupTitle.textContent = "Copy this setup prompt";
    setupStatus.textContent = "Your browser blocked the clipboard: the prompt is selected below. "
      + pasteHint.replace("Paste it into", "Copy it, then paste it into");
    window.getSelection().selectAllChildren(setupPrompt);
  }
}
document.querySelector("#setup").onclick = async () => {
  setupPrompt.textContent = promptText.textContent;
  setupDialog.showModal();
  await copySetupPrompt();
};
document.querySelector("#setup-copy").onclick = copySetupPrompt;
document.querySelector("#setup-manual").onclick = () => {
  setupDialog.close();
  document.querySelector("#manual").open = true;
};
document.querySelector("#setup-bundle").addEventListener("click", (event) => {
  if (event.currentTarget.getAttribute("href") === "#install") setupDialog.close();
});
setupDialog.addEventListener("click", (event) => {  // a click on the backdrop closes it
  if (event.target === setupDialog) setupDialog.close();
});

// The install command for the visitor's platform, from the published wheels (wheels/latest.json).
const installs = {
  windows: (url) => `py -m venv $HOME\\.simrun-venv; & $HOME\\.simrun-venv\\Scripts\\pip install ${url}; & $HOME\\.simrun-venv\\Scripts\\simrun serve --open`,
  linux: (url) => `python3 -m venv ~/.simrun-venv && ~/.simrun-venv/bin/pip install ${url} && ~/.simrun-venv/bin/simrun serve --open`,
  macos: (url) => `python3 -m venv ~/.simrun-venv && ~/.simrun-venv/bin/pip install ${url} && ~/.simrun-venv/bin/simrun serve --open`,
};
const platformButtons = [...document.querySelectorAll(".platforms button")];
const guessed = /Win/.test(navigator.platform) ? "windows" : /Mac/.test(navigator.platform) ? "macos" : "linux";
fetch("wheels/latest.json").then((r) => r.json()).then((latest) => {
  const show = (os) => {
    platformButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.os === os)));
    commandText.textContent = installs[os](new URL(latest.wheels[os], wheelsUrl).href);
  };
  platformButtons.forEach((b) => (b.onclick = () => show(b.dataset.os)));
  show(guessed);
  // The one-click Claude Desktop bundle for this platform (tools/build_mcpb.py)
  const bundle = latest.bundles && latest.bundles[guessed];
  if (bundle) {
    for (const link of document.querySelectorAll("#bundle, #setup-bundle")) {
      link.href = new URL(bundle, wheelsUrl).href;
      link.setAttribute("download", "");
    }
    const names = { windows: "Windows", linux: "Linux", macos: "macOS (Apple silicon)" };
    document.querySelector("#bundle-note").insertAdjacentHTML("afterbegin",
      `For ${names[guessed]}; <a href="wheels/">other platforms</a>. `);
  }
}).catch(() => {
  document.querySelector(".platforms").hidden = true;
});



// Render each recorded trace once per size. Motion blends these two textures on the compositor.
const textures = [...document.querySelectorAll(".signal canvas")];
function paintTrace(canvas, samples) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const density = Math.min(devicePixelRatio, 2);
  const ctx = canvas.getContext("2d");
  if (!ctx || !width || !height) return;
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  ctx.scale(density, density);
  const pitch = width / samples.length;
  const mobile = innerWidth <= 740;
  const middle = height * (mobile ? .445 : .36);
  const amplitude = Math.min(height * (mobile ? .17 : .26), 330);
  const edge = "#14213d";
  const rib = ctx.createLinearGradient(0, 0, pitch, 0);
  rib.addColorStop(0, "#080e23a8");
  rib.addColorStop(.22, "#0c162e4d");
  rib.addColorStop(.58, "#0c162e00");
  rib.addColorStop(.91, "#fff5e421");
  rib.addColorStop(1, "#fff5e40a");
  const shade = (y, radius, colors) => {
    const fill = ctx.createLinearGradient(0, y - radius, 0, y + radius);
    for (const [offset, color] of colors) fill.addColorStop(offset, color);
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, pitch + 1, height);
  };
  samples.forEach((sample, i) => {
    // A short weighted average preserves sustained latency spikes across adjacent flutes.
    const average = [-2,-1,0,1,2].reduce((total, k) =>
      total + (samples[i+k] ?? sample) * (3 - Math.abs(k)), 0) / 9;
    const x = i / samples.length;
    const load = Math.max(0, Math.min(1, (average - 8) / 10));
    const y = middle + amplitude * (.17 * Math.sin(9 * x + .7) + .24 - .58 * load);
    const radius = amplitude * (.70 + .46 * load);
    shade(y, radius, [[0,edge],[.14,"#233659"],[.33,"#637699"],[.54,"#f4ede0"],[.7,"#7689a7"],[.88,"#2a3e64"],[1,edge]]);
    ctx.globalAlpha = Math.min(1, .12 + 1.15 * Math.exp(-(((x - .55) / .20) ** 2)) + .24 * load);
    shade(y, radius, [[0,edge],[.14,"#34304b"],[.30,"#963f49"],[.47,"#ff7361"],[.58,"#ff6b5b"],[.74,"#a0434a"],[.9,"#392b42"],[1,edge]]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = rib;
    ctx.fillRect(0, 0, pitch + .4, height);
    ctx.translate(pitch, 0);
  });
}
function drawSignal() {
  paintTrace(textures[0], checkout.before.latency);
  paintTrace(textures[1], checkout.after.latency);
}
new ResizeObserver(drawSignal).observe(document.querySelector(".signal"));
drawSignal();


// The recorded agent session: reveal its steps one by one the first time it scrolls into view.
const session = document.querySelector(".session");
const steps = [...session.children];
let replayTimer;
function replaySession() {
  clearTimeout(replayTimer);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  session.classList.add("replaying");
  steps.forEach((step) => step.classList.add("hidden"));
  let i = 0;
  const next = () => {
    steps[i].classList.remove("hidden");
    i += 1;
    if (i < steps.length) replayTimer = setTimeout(next, i === 1 ? 900 : 1300);
  };
  replayTimer = setTimeout(next, 200);
}
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {  // hidden until it comes into view
  session.classList.add("replaying");
  steps.forEach((step) => step.classList.add("hidden"));
}
document.querySelector("#replay-session").onclick = replaySession;
new IntersectionObserver((entries, observer) => {
  if (entries.some((e) => e.isIntersecting)) { observer.disconnect(); replaySession(); }
}, { threshold: .25 }).observe(session);
