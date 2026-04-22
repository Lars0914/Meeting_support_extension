const STORAGE_KEY = "mse_flow";

/** @typedef {{ step: 'setup' | 'main', setup?: { jobDescription: string, resume: string, extraPrompt: string } }} FlowState */

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return /** @type {FlowState} */ (JSON.parse(raw));
  } catch {
    return null;
  }
}

function saveState(state) {
  if (!state) localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function loadNormalizedState() {
  const s = loadState();
  if (!s || s.step === "auth") {
    const next = /** @type {FlowState} */ ({
      step: "setup",
      setup: s?.setup || {
        jobDescription: "",
        resume: "",
        extraPrompt: "",
      },
    });
    saveState(next);
    return next;
  }
  return s;
}

const el = {
  pageSetup: /** @type {HTMLElement} */ (document.getElementById("page-setup")),
  jobDescription: /** @type {HTMLTextAreaElement} */ (document.getElementById("job-description")),
  resume: /** @type {HTMLTextAreaElement} */ (document.getElementById("resume")),
  extraPrompt: /** @type {HTMLTextAreaElement} */ (document.getElementById("extra-prompt")),
  btnStart: /** @type {HTMLButtonElement} */ (document.getElementById("btn-start")),
  setupError: /** @type {HTMLElement} */ (document.getElementById("setup-error")),
};

function showSetup(show) {
  el.pageSetup.classList.toggle("hidden", !show);
}

function setSetupError(message) {
  if (!message) {
    el.setupError.classList.add("hidden");
    el.setupError.textContent = "";
    return;
  }
  el.setupError.textContent = message;
  el.setupError.classList.remove("hidden");
}

function openMainWindow() {
  const url = chrome.runtime.getURL("main-window.html");
  const w = Math.max(480, Math.round(screen.availWidth * 0.96));
  const h = Math.max(400, Math.round(screen.availHeight * 0.96));
  const left = Math.round(screen.availLeft + (screen.availWidth - w) / 2);
  const top = Math.round(screen.availTop + (screen.availHeight - h) / 2);
  chrome.windows.create({
    url,
    type: "popup",
    width: w,
    height: h,
    left,
    top,
    focused: true,
  });
}

function applyState(state) {
  const onSetup = state.step === "setup" || state.step === "main";
  showSetup(onSetup);

  if (onSetup && state.setup) {
    el.jobDescription.value = state.setup.jobDescription || "";
    el.resume.value = state.setup.resume || "";
    el.extraPrompt.value = state.setup.extraPrompt || "";
  }

  el.btnStart.textContent = state.step === "main" ? "Open meeting panel" : "Start";
}

function readSetupFromForm() {
  return {
    jobDescription: el.jobDescription.value.trim(),
    resume: el.resume.value.trim(),
    extraPrompt: el.extraPrompt.value.trim(),
  };
}

el.btnStart.addEventListener("click", async () => {
  const prev = loadState();
  const setup = readSetupFromForm();
  setSetupError("");
  el.btnStart.disabled = true;

  try {
    if (prev?.step !== "main") {
      const { sessionId, trainingMessage } = await mseCreateSession(setup);
      await chrome.storage.local.set({
        mse_ai_session: { sessionId, trainingMessage, createdAt: Date.now() },
      });
    }
    /** @type {FlowState} */
    const next = { step: "main", setup };
    saveState(next);
    applyState(next);
    openMainWindow();
    if (prev?.step !== "main") {
      window.close();
    }
  } catch (e) {
    setSetupError(e instanceof Error ? e.message : String(e));
  } finally {
    el.btnStart.disabled = false;
  }
});

const CAPTION_STORAGE_KEY = "meetCaptions";

function initTranscriptDump() {
  const btn = /** @type {HTMLButtonElement | null} */ (document.getElementById("btn-transcript-dump"));
  const out = /** @type {HTMLElement | null} */ (document.getElementById("transcript-diag-out"));
  if (!btn || !out) return;

  btn.addEventListener("click", () => {
    out.textContent = "…";
    chrome.storage.local.get(CAPTION_STORAGE_KEY, (data) => {
      if (chrome.runtime.lastError) {
        out.textContent = chrome.runtime.lastError.message ?? "storage error";
        return;
      }
      const cap = data[CAPTION_STORAGE_KEY];
      if (!cap) {
        out.textContent =
          "No data. Chrome 135+, meeting panel → Listen (Meeting tab), and a Meet/Teams/Zoom tab must be open.";
        return;
      }
      out.textContent = JSON.stringify(cap, null, 2);
    });
  });
}

function init() {
  applyState(loadNormalizedState());
  initTranscriptDump();
}

init();
