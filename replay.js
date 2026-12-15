const motion = matchMedia("(prefers-reduced-motion: reduce)");
const opening = document.querySelector("#opening");
const logo = document.querySelector(".brand");
const header = document.querySelector("header");
const main = document.querySelector("main");
const lockup = opening.querySelector(".lockup");
let openingTimeout;

function finishOpening() {
  clearTimeout(openingTimeout);
  opening.hidden = true;
  for (const animation of opening.getAnimations?.({subtree: true}) ?? []) animation.cancel();
  header.inert = main.inert = document.querySelector("footer").inert = false;
  logo.style.visibility = "";
  syncClock();
}

function startOpening() {
  if (motion.matches || !opening.getAnimations || !opening.animate) return finishOpening();
  opening.hidden = false;
  header.inert = main.inert = document.querySelector("footer").inert = true;
  logo.style.visibility = "hidden";
  syncClock();
  // Do not leave the page locked if animations are interrupted or disabled.
  openingTimeout = setTimeout(finishOpening, 4500);
  const spell = opening.querySelector(".name").getAnimations()[0];
  if (!spell) return finishOpening();
  spell.finished.then(() => {
    if (opening.hidden) return;
    const start = lockup.getBoundingClientRect();
    const end = logo.querySelector("img").getBoundingClientRect();
    const x = end.left + end.width / 2 - start.left - start.width / 2;
    const y = end.top + end.height / 2 - start.top - start.height / 2;
    const timing = {duration: 850, delay: 330, easing: "cubic-bezier(.7,0,.18,1)", fill: "forwards"};
    lockup.animate([{transform: "none"}, {transform: `translate(${x}px,${y}px) scale(${end.width / start.width})`}], timing);
    const reveal = opening.animate([{backgroundColor: "#14213d"}, {backgroundColor: "transparent"}], timing);
    reveal.finished.then(finishOpening, () => {});
  }, () => {});
}

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !opening.hidden) finishOpening();
});
logo.onclick = event => {
  event.preventDefault();
  window.scrollTo(0, 0);
  startOpening();
};

const {before, after, evaluated, full, feasible, budget} = checkout;
const money = amount => amount.toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(amount) ? 0 : 2
});
const savings = money(Math.round((before.monthly - after.monthly) * 100) / 100);
const measures = [
  ["Monthly compute", run => money(run.monthly)],
  ["Peak p99 latency", run => run.p99.toFixed(3) + " ms"],
  ["Availability", run => run.availability.toFixed(3) + "%"]
];
const stages = [
  {
    text: "Can we cut checkout costs at 2,400 requests per second?",
    title: "Checkout targets",
    rows: [["Monthly budget", money(budget)], ["Peak p99 latency", "Under 100 ms"], ["Availability", "Above 99.9%"]]
  },
  {
    text: "The original design handles peak traffic for " + money(before.monthly) + " a month.",
    title: "Original design",
    rows: measures.map(([name, value]) => [name, value(before)])
  },
  {
    text: "SimRUN tests fewer replicas with more cores per database.",
    title: "Capacity search",
    rows: [["Designs evaluated", evaluated], ["Simulated in full", full], ["Met search targets", feasible]]
  },
  {
    text: "Checkout costs " + savings + " less per month and responds faster.",
    title: "Peak comparison",
    rows: measures.map(([name, value]) => [name, value(before), value(after)])
  }
];

function makeElement(tag, content, parent, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== null) node.textContent = content;
  parent.append(node);
  return node;
}

const story = document.querySelector(".narrative");
const panel = document.querySelector("aside");
const buttons = [...document.querySelectorAll(".stages button")];
const pause = document.querySelector("#pause");
const line = document.querySelector(".rail div");
const layers = stages.map(({text, title, rows}, i) => {
  const question = makeElement("p", text, story, "layer");
  const summary = makeElement("div", null, panel, "layer");
  makeElement("h2", title, summary);
  if (i === 3) {
    const labels = makeElement("div", null, summary, "pair labels");
    makeElement("span", "", labels);
    makeElement("span", "Original", labels);
    makeElement("span", "Optimized", labels);
  }
  for (const row of rows) {
    const entry = makeElement("div", null, summary, i === 3 ? "pair" : "single");
    row.forEach((v, j) => makeElement(j ? "b" : "span", v, entry));
  }
  return [question, summary];
});

const designs = [before, after].map(({sizes}) => [
  makeElement("span", "API × " + sizes.api_replicas, document.querySelector(".api"), "layer"),
  makeElement("span", sizes.db_replicas + " DBs × " + sizes.db_cores + " cores", document.querySelector(".db"), "layer")
]);
const table = document.querySelector("#example tbody");
for (const [name, value] of [
  ["API replicas", run => run.sizes.api_replicas],
  ["Database replicas", run => run.sizes.db_replicas],
  ["Cores per database", run => run.sizes.db_cores],
  ...measures
]) {
  const tr = table.insertRow();
  makeElement("th", name, tr).scope = "row";
  [before, after].forEach(run => makeElement("td", value(run), tr));
}
document.querySelector("#finding").textContent =
  "The optimized design saves " + savings + " a month in compute. At peak traffic, p99 latency drops by " +
  (before.p99 - after.p99).toFixed(3) + " ms and availability rises by " +
  (after.availability - before.availability).toFixed(3) + " percentage points.";
document.querySelector("#method").textContent =
  "SimRUN evaluated " + evaluated + " configurations in the sized_checkout example. The table shows two 30-second simulations with seed " +
  before.seed + ", excluding the first five seconds from the summary. Latency covers successful checkouts. The optimizer separately verified the recommendation on fresh seeds.";

let current = -1;
let progress = 0;
let playing = !motion.matches;
let visible = false;
let frame;
let last;
const duration = 26000;

function setLayer(nodes, show) {
  for (const node of nodes) {
    node.classList.toggle("visible", show);
    node.setAttribute("aria-hidden", String(!show));
  }
}
function display(position) {
  progress = Math.min(position, 1);
  const stage = Math.min(Math.floor(progress * stages.length), stages.length - 1);
  line.style.transform = "scaleX(" + progress + ")";
  if (stage === current) return;
  current = stage;
  header.dataset.step = stage;
  layers.forEach((nodes, i) => {
    setLayer(nodes, i === stage);
    buttons[i].setAttribute("aria-pressed", String(i === stage));
  });
  designs.forEach((nodes, i) => setLayer(nodes, i === Number(stage >= 2)));
}

function tick(now) {
  if (last !== null) display(progress + (now - last) / duration);
  last = now;
  if (progress < 1) frame = requestAnimationFrame(tick);
  else {
    playing = false;
    syncClock();
  }
}

function syncClock() {
  cancelAnimationFrame(frame);
  last = null;
  const running = visible && playing && opening.hidden && !document.hidden;
  header.classList.toggle("running", running);
  if (running) frame = requestAnimationFrame(tick);
  const label = playing ? "Pause walkthrough" : progress === 1 ? "Replay walkthrough" : "Play walkthrough";
  pause.setAttribute("aria-label", label);
  pause.title = label;
  pause.querySelector("path").setAttribute("d", playing ? "M8 5v14M16 5v14" :
    progress === 1 ? "M4 10a8 8 0 1 1 1 7M4 4v6h6" : "M6 4l13 8-13 8Z");
}
pause.onclick = () => {
  if (progress === 1) {
    display(0);
    if (!motion.matches) {
      line.animate([{transform: "scaleX(1)"}, {transform: "scaleX(0)"}],
        {duration: 620, easing: "cubic-bezier(.4,0,.2,1)"});
    }
  }
  playing = !playing;
  syncClock();
};
buttons.forEach((button, i) => button.onclick = () => {
  playing = false;
  display((i + .5) / stages.length);
  syncClock();
});
motion.onchange = () => {
  if (motion.matches) {
    playing = false;
    finishOpening();
  }
  syncClock();
};
document.addEventListener("visibilitychange", syncClock);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  syncClock();
}).observe(document.querySelector(".demo"));
display(0);
syncClock();
if (!opening.hidden) startOpening();
