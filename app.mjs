import { analyzeEvidence, evidenceRecords, renderReport } from "./core.mjs";
import { scenarios } from "./scenarios.mjs";

const byId = id => document.getElementById(id);
const scenarioList = byId("scenarios");
const stepper = byId("stepper");
const replayButton = byId("replay");
const upload = byId("evidence-upload");
const stageSummary = byId("stage-summary");
const recordList = byId("records");
const recordDetail = byId("record-detail");
const findings = byId("findings");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const tones = { pass: "Verified", fail: "Failed", warn: "Review", unknown: "Unverified" };
let scenarioIndex = 0;
let stageIndex = 1;
let imported = null;
let playing = null;
let importSequence = 0;
let toastTimer = null;
let activeRecord = null;
let records = [];

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function setPressed(node, pressed) {
  node.setAttribute("aria-pressed", String(pressed));
}

function statusTag(label, tone) {
  const tag = element("span", "tag", label);
  tag.dataset.tone = tone;
  return tag;
}

function button(className, text, onClick) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function currentScenario() {
  return scenarioIndex === scenarios.length ? imported : scenarios[scenarioIndex];
}

function stopReplay() {
  if (playing) window.clearTimeout(playing);
  playing = null;
  replayButton.querySelector("span").textContent = "Play replay";
  replayButton.setAttribute("aria-label", "Play scenario replay");
}

function selectScenario(index) {
  stopReplay();
  scenarioIndex = index;
  stageIndex = index === scenarios.length ? 0 : 1;
  activeRecord = null;
  render();
}

function selectStage(index) {
  stopReplay();
  stageIndex = index;
  activeRecord = null;
  render();
}

function startReplay() {
  if (playing) {
    stopReplay();
    return;
  }
  const steps = currentScenario().stages;
  if (steps.length < 2) return;
  if (reducedMotion.matches) {
    selectStage((stageIndex + 1) % steps.length);
    return;
  }

  stageIndex = 0;
  function advance() {
    activeRecord = null;
    render();
    if (stageIndex === steps.length - 1) {
      stopReplay();
      return;
    }
    playing = window.setTimeout(() => {
      stageIndex += 1;
      advance();
    }, 1800);
  }
  advance();
  replayButton.querySelector("span").textContent = "Pause replay";
  replayButton.setAttribute("aria-label", "Pause scenario replay");
}

function renderScenarios() {
  const available = imported ? [...scenarios, imported] : scenarios;
  while (scenarioList.children.length < available.length) {
    const index = scenarioList.children.length;
    const node = button("scenario", undefined, () => selectScenario(index));
    node.append(element("span"), element("span"));
    node.lastElementChild.append(element("strong"), element("small"));
    scenarioList.append(node);
  }
  available.forEach((scenario, index) => {
    const node = scenarioList.children[index];
    node.firstElementChild.textContent = index === scenarios.length ? "↑" : String(index + 1).padStart(2, "0");
    node.querySelector("strong").textContent = scenario.name;
    node.querySelector("small").textContent = scenario.subtitle;
    setPressed(node, index === scenarioIndex);
  });
}

function renderStages(scenario) {
  stepper.dataset.single = String(scenario.stages.length === 1);
  while (stepper.children.length > scenario.stages.length) stepper.lastElementChild.remove();
  while (stepper.children.length < scenario.stages.length) {
    const index = stepper.children.length;
    const node = button("step", undefined, () => selectStage(index));
    node.append(element("span", null, String(index + 1).padStart(2, "0")), document.createTextNode(""));
    stepper.append(node);
  }
  scenario.stages.forEach((stage, index) => {
    const node = stepper.children[index];
    node.lastChild.textContent = stage.label;
    setPressed(node, index === stageIndex);
  });
  replayButton.disabled = scenario.stages.length < 2;
  if (reducedMotion.matches) {
    replayButton.querySelector("span").textContent = "Next stage";
    replayButton.setAttribute("aria-label", "Go to next scenario stage");
  }
}

function mapNode(title, detail, tone) {
  const node = element("div", "network-node");
  if (tone) node.dataset.tone = tone;
  node.append(element("strong", null, title), element("code", null, detail));
  return node;
}

function pathLine(tone, extra = "") {
  const line = element("div", `map-link ${extra}`);
  line.dataset.tone = tone;
  line.setAttribute("aria-hidden", "true");
  return line;
}

function dnsSummary(row) {
  if (!row.network.dns) return "No DNS sample";
  const { status, answers } = row.network.dns;
  if (status === "nxdomain") return "NXDOMAIN";
  if (status === "timeout") return "DNS timeout";
  return answers.join(", ");
}

function renderMap(analysis) {
  const [left, right] = analysis.rows;
  const endpoint = analysis.bundle.endpoint;
  byId("network-map").replaceChildren(
    mapNode(left.network.label, dnsSummary(left), left.tone),
    pathLine(left.tone),
    mapNode("Private endpoint", endpoint.privateIp),
    pathLine(right.tone, "right"),
    mapNode(right.network.label, dnsSummary(right), right.tone),
  );
}

function chooseRecord(id, navigate = false) {
  const selected = records.find(record => record.id === id);
  if (!selected) return;
  activeRecord = id;
  recordDetail.textContent = `${selected.type}\n\n${JSON.stringify(selected.value, null, 2)}`;
  Array.from(recordList.children).forEach(node => setPressed(node, node.textContent === id));
  if (navigate) {
    recordDetail.focus({ preventScroll: true });
    recordDetail.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "nearest" });
  }
}

function renderFindings(rows) {
  const cards = rows.map(row => {
    const article = element("article", "finding");
    const heading = element("div", "finding-head");
    heading.append(element("span", null, row.network.label), statusTag(tones[row.tone], row.tone));
    const next = element("p", "next");
    next.append(element("strong", null, "Next step"), document.createTextNode(` ${row.action}`));
    const references = element("div", "evidence-buttons");
    references.setAttribute("aria-label", "References for this finding");
    row.evidence.forEach(id => {
      const node = button("record-button", id, () => chooseRecord(id, true));
      node.setAttribute("aria-label", `Show evidence ${id}`);
      references.append(node);
    });
    article.append(heading, element("h3", null, row.title), element("p", null, row.detail), next, references);
    return article;
  });
  findings.replaceChildren(...cards);
}

function render() {
  const scenario = currentScenario();
  const stage = scenario.stages[stageIndex];
  const analysis = analyzeEvidence(stage.snapshot);
  const { bundle, verifiedCount, rows } = analysis;
  byId("source-label").textContent = scenarioIndex === scenarios.length ? "Imported evidence" : "Simulated workspace";
  byId("hero-host").textContent = bundle.hostname;
  byId("hero-ip").textContent = bundle.endpoint.privateIp;
  byId("scenario-title").textContent = scenario.name;
  renderScenarios();
  renderStages(scenario);
  const tone = verifiedCount === rows.length ? "pass" : rows.some(row => row.tone === "fail") ? "fail" : "warn";
  const status = stage.status || `${verifiedCount}/${rows.length} verified`;
  stageSummary.replaceChildren(statusTag(status, tone), element("p", null, stage.description));
  renderMap(analysis);
  renderFindings(rows);
  records = evidenceRecords(bundle);
  byId("evidence-count").textContent = `${records.length} records · ${verifiedCount}/${rows.length} reads verified`;
  recordList.replaceChildren(...records.map(record => button("record-button", record.id, () => chooseRecord(record.id))));
  chooseRecord(records.some(record => record.id === activeRecord) ? activeRecord : records[0].id);
}

function tell(message) {
  window.clearTimeout(toastTimer);
  const toast = byId("toast");
  toast.hidden = false;
  toast.textContent = message;
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 6800);
}

byId("import-trigger").addEventListener("click", () => upload.click());
upload.addEventListener("change", async () => {
  const [file] = upload.files;
  const request = ++importSequence;
  upload.value = "";
  if (!file) return;

  try {
    if (file.size > 256_000) throw new Error("Choose a JSON bundle smaller than 256 KB.");
    const snapshot = analyzeEvidence(JSON.parse(await file.text())).bundle;
    if (request !== importSequence) return;
    imported = {
      name: snapshot.label, subtitle: "Your local evidence bundle",
      stages: [{ label: "Snapshot", description: "These findings come from the records you supplied.", snapshot }],
    };
    selectScenario(scenarios.length);
    tell("Evidence loaded. Review the findings before exporting.");
  } catch (error) {
    if (request === importSequence) tell(`Unable to import evidence. ${error.message}`);
  }
});

byId("export-trigger").addEventListener("click", () => {
  const scenario = currentScenario();
  const report = renderReport(scenario.stages[stageIndex].snapshot);
  const url = URL.createObjectURL(new Blob([report], { type: "text/markdown;charset=utf-8" }));
  const link = element("a");
  link.href = url;
  link.download = "azure-private-endpoint-report.md";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  tell("Incident report exported.");
});

replayButton.addEventListener("click", startReplay);
reducedMotion.addEventListener("change", () => { stopReplay(); renderStages(currentScenario()); });
stageSummary.setAttribute("role", "status");
render();
