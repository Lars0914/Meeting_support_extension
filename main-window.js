const STORAGE_KEY = "mse_flow";
const CAPTION_STORAGE_KEY = "meetCaptions";
const MIN_CHROME_FOR_TAB_SPEECH = 135;
const MEET_TAB_TRANSCRIPT_LABEL = "Others";
const SUPPORTED_MEETING_URL_PATTERNS = [
  "https://meet.google.com/*",
  "https://teams.microsoft.com/*",
  "https://*.zoom.us/*",
  "https://app.zoom.us/*",
];
const SUPPORTED_MEETING_APPS_TEXT = "Google Meet, Microsoft Teams, or Zoom";
const TRANSCRIPT_MAX_ROWS = 50;
const TRANSCRIPT_MAX_NAME = 120;
const TRANSCRIPT_MAX_TEXT = 4000;

/** @type {() => void} */
let stopMeetTabAudioIfActive = () => {};

/** @typedef {{ step: string, setup?: { jobDescription?: string } }} FlowState */

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return /** @type {FlowState} */ (JSON.parse(raw));
  } catch {
    return null;
  }
}

function clearStoredMeetingSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  try {
    chrome.storage?.local?.remove?.(["mse_ai_session", CAPTION_STORAGE_KEY], () => void chrome.runtime?.lastError);
  } catch {
    /* ignore */
  }
}

window.addEventListener("pagehide", (ev) => {
  if (ev.persisted) return;
  stopMeetTabAudioIfActive();
  clearStoredMeetingSession();
});

const modal = /** @type {HTMLElement} */ (document.getElementById("floating-modal"));
const dragHandle = /** @type {HTMLElement} */ (document.getElementById("drag-handle"));
const mainAnswerBody = /** @type {HTMLElement} */ (document.getElementById("main-answer-body"));
const btnClose = /** @type {HTMLButtonElement} */ (document.getElementById("btn-close"));
const btnMinimize = /** @type {HTMLButtonElement} */ (document.getElementById("btn-minimize"));
const sidebarList = /** @type {HTMLUListElement} */ (document.getElementById("sidebar-list"));
const sidebarStatus = /** @type {HTMLElement} */ (document.getElementById("sidebar-status"));
const sidebarScroll = /** @type {HTMLElement | null} */ (document.getElementById("sidebar-scroll"));
const agentStatus = /** @type {HTMLElement | null} */ (document.getElementById("agent-status"));
const userMeetingQuestion = /** @type {HTMLTextAreaElement | null} */ (
  document.getElementById("user-meeting-question")
);
const btnAskCoach = /** @type {HTMLButtonElement | null} */ (document.getElementById("btn-ask-coach"));

let streamBusy = false;

function scrollToBottom(el) {
  if (!el) return;
  requestAnimationFrame(() => {
    el.scrollTop = el.scrollHeight;
  });
}

function renderFromState() {
  const state = loadState();
  if (!state || state.step !== "main") {
    if (agentStatus) agentStatus.classList.add("hidden");
    mainAnswerBody.innerHTML = '<p class="muted">Return to the extension popup and press Start.</p>';
    scrollToBottom(mainAnswerBody);
    return;
  }

  mainAnswerBody.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = "Connecting to interview coach…";
  mainAnswerBody.appendChild(loading);
  scrollToBottom(mainAnswerBody);
  hydrateTrainingAndHints();
}

function renderSidebarTranscript(raw) {
  const data =
    /** @type {{ items?: { name: string; text: string }[]; listening?: boolean } | undefined} */ (raw);
  const items = data?.items;
  const tabListening = !!data?.listening;

  if (!items || items.length === 0) {
    sidebarList.replaceChildren();
    if (tabListening) {
      sidebarStatus.textContent = "Listening… (meeting tab audio only).";
    } else {
      sidebarStatus.textContent = `Press “Listen (Meeting tab)” with ${SUPPORTED_MEETING_APPS_TEXT} open. Transcript uses tab audio only, not your mic.`;
    }
    sidebarStatus.classList.remove("hidden");
    scrollToBottom(sidebarScroll);
    return;
  }

  sidebarStatus.classList.add("hidden");
  sidebarList.replaceChildren();

  for (const line of items) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "caption-name";
    name.textContent = line.name || "?";
    li.appendChild(name);
    li.appendChild(document.createTextNode(": "));
    const script = document.createElement("span");
    script.className = "caption-text";
    script.textContent = line.text || "";
    li.appendChild(script);
    sidebarList.appendChild(li);
  }

  scrollToBottom(sidebarScroll);
}

function hydrateTrainingAndHints() {
  const state = loadState();
  if (!state || state.step !== "main") return;

  chrome.storage.local.get(["mse_ai_session"], (obj) => {
    if (chrome.runtime.lastError) return;
    const s = obj.mse_ai_session;

    if (agentStatus) {
      if (s?.trainingMessage) {
        agentStatus.textContent = s.trainingMessage;
        agentStatus.classList.remove("hidden");
      } else {
        agentStatus.classList.add("hidden");
      }
    }

    if (!s?.sessionId) {
      mainAnswerBody.replaceChildren();
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent =
        "No AI session. Open the extension popup and press Start. If you use a custom API URL, set chrome.storage.local key mse_api_base.";
      mainAnswerBody.appendChild(p);
      scrollToBottom(mainAnswerBody);
      return;
    }

    mainAnswerBody.replaceChildren();
    const done = document.createElement("p");
    done.className = "training-done";
    done.textContent = s.trainingMessage || "Ready.";
    const hint = document.createElement("p");
    hint.className = "muted";
    hint.textContent =
      "Use “Your question (meeting)” below, or right-click a recruiter line in the live transcript. Answers stream here; extra rules from setup apply to every reply.";
    mainAnswerBody.appendChild(done);
    mainAnswerBody.appendChild(hint);
    scrollToBottom(mainAnswerBody);
  });
}

function runCoachStream(question, sourceLabel) {
  const q = question.trim();
  if (!q || streamBusy) return;

  streamBusy = true;
  if (btnAskCoach) btnAskCoach.disabled = true;

  const hr = document.createElement("hr");
  hr.className = "answer-divider";
  mainAnswerBody.appendChild(hr);
  const qh = document.createElement("div");
  qh.className = "answer-q";
  qh.textContent = `${sourceLabel}: ${q}`;
  mainAnswerBody.appendChild(qh);
  const out = document.createElement("p");
  out.className = "answer-stream";
  mainAnswerBody.appendChild(out);

  mseStreamRecruiterAnswer(
    q,
    (tok) => {
      out.textContent += tok;
    },
    () => {
      streamBusy = false;
      if (btnAskCoach) btnAskCoach.disabled = false;
    },
    (err) => {
      out.textContent += `\n\n— ${err}`;
    },
  );
}

function initRecruiterQuestionMenu() {
  sidebarList.addEventListener("contextmenu", (e) => {
    const li = e.target.closest("li");
    if (!li || !sidebarList.contains(li)) return;
    e.preventDefault();

    const textEl = li.querySelector(".caption-text");
    const question = (textEl?.textContent || li.textContent || "").trim();
    if (!question) return;

    runCoachStream(question, "Recruiter (tab audio)");
  });
}

function initMeetingQuestionComposer() {
  if (!userMeetingQuestion || !btnAskCoach) return;

  const submit = () => {
    const q = userMeetingQuestion.value.trim();
    if (!q) return;
    userMeetingQuestion.value = "";
    runCoachStream(q, "You (meeting)");
  };

  btnAskCoach.addEventListener("click", () => submit());

  userMeetingQuestion.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    submit();
  });
}

function initTranscriptFeed() {
  if (!chrome.storage?.local?.get) return;

  chrome.storage.local.get([CAPTION_STORAGE_KEY], (obj) => {
    if (chrome.runtime.lastError) return;
    renderSidebarTranscript(obj[CAPTION_STORAGE_KEY]);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[CAPTION_STORAGE_KEY]) return;
    renderSidebarTranscript(changes[CAPTION_STORAGE_KEY].newValue);
  });
}

function isInteractiveTarget(e) {
  const t = /** @type {HTMLElement} */ (e.target);
  return !!t.closest("button, a, input, textarea, select, [data-no-drag], .answer-composer");
}

function shouldStartDrag(e) {
  if (e.button !== 0 || isInteractiveTarget(e)) return false;
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.closest(".main-answer-body") || t.closest(".main-sidebar") || t.closest(".answer-composer")) return false;
  return true;
}

let dragging = false;
let startX = 0;
let startY = 0;
let origLeft = 0;
let origTop = 0;

function syncModalPixelPosition() {
  const rect = modal.getBoundingClientRect();
  modal.style.left = `${rect.left}px`;
  modal.style.top = `${rect.top}px`;
  modal.style.right = "auto";
  modal.style.bottom = "auto";
  modal.style.transform = "none";
}

function onPointerDown(e) {
  if (!shouldStartDrag(e)) return;
  dragging = true;
  syncModalPixelPosition();
  const rect = modal.getBoundingClientRect();
  origLeft = rect.left;
  origTop = rect.top;
  startX = e.clientX;
  startY = e.clientY;
  document.body.style.cursor = "grabbing";
  dragHandle.style.cursor = "grabbing";
  modal.style.cursor = "grabbing";
  e.preventDefault();
}

function onPointerMove(e) {
  if (!dragging) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  let left = origLeft + dx;
  let top = origTop + dy;
  const w = modal.offsetWidth;
  const h = modal.offsetHeight;
  const pad = 12;
  const maxL = window.innerWidth - w - pad;
  const maxT = window.innerHeight - h - pad;
  left = Math.min(Math.max(pad, left), Math.max(pad, maxL));
  top = Math.min(Math.max(pad, top), Math.max(pad, maxT));
  modal.style.left = `${left}px`;
  modal.style.top = `${top}px`;
}

function onPointerUp() {
  if (!dragging) return;
  dragging = false;
  document.body.style.cursor = "";
  dragHandle.style.cursor = "move";
  modal.style.cursor = "";
}

modal.addEventListener("mousedown", onPointerDown);
document.addEventListener("mousemove", onPointerMove);
document.addEventListener("mouseup", onPointerUp);

btnClose.addEventListener("click", () => {
  clearStoredMeetingSession();
  window.close();
});

btnMinimize.addEventListener("click", () => {
  if (!chrome.windows?.getCurrent) {
    window.close();
    return;
  }
  chrome.windows.getCurrent((win) => {
    if (win?.id != null) chrome.windows.update(win.id, { state: "minimized" });
  });
});

function chromiumMajorFromUa() {
  const ua = navigator.userAgent;
  const chromeMatch = ua.match(/Chrome\/(\d+)/);
  if (chromeMatch) return parseInt(chromeMatch[1], 10);
  return 0;
}

function initMeetTabTranscription() {
  const btnStart = /** @type {HTMLButtonElement | null} */ (document.getElementById("btn-tab-transcribe"));
  const btnStop = /** @type {HTMLButtonElement | null} */ (document.getElementById("btn-tab-transcribe-stop"));
  const audioSink = /** @type {HTMLAudioElement | null} */ (document.getElementById("mse-tab-audio-sink"));
  if (!btnStart || !btnStop || !audioSink) return;

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    btnStart.disabled = true;
    btnStart.title = "Web Speech API not available in this context.";
    return;
  }

  /** @type {MediaStream | null} */
  let meetStream = null;
  /** @type {SpeechRecognition | null} */
  let recognition = /** @type {SpeechRecognition | null} */ (null);
  /** @type {MediaStreamTrack | null} */
  let speechTrack = null;
  let listening = false;
  /** @type {{ name: string; text: string }[]} */
  let transcriptItems = [];

  function setListeningUi(active) {
    listening = active;
    btnStart.classList.toggle("hidden", active);
    btnStart.disabled = active;
    btnStop.classList.toggle("hidden", !active);
    btnStop.disabled = !active;
  }

  function writeItemsToStorage() {
    if (!chrome.storage?.local?.set) return;
    const clipped = transcriptItems.slice(-TRANSCRIPT_MAX_ROWS).map((row) => ({
      name: (row?.name || MEET_TAB_TRANSCRIPT_LABEL).slice(0, TRANSCRIPT_MAX_NAME),
      text: (row?.text || "").slice(0, TRANSCRIPT_MAX_TEXT),
    }));
    try {
      chrome.storage.local.set(
        {
          [CAPTION_STORAGE_KEY]: {
            items: clipped,
            updatedAt: Date.now(),
            listening: listening,
          },
        },
        () => void chrome.runtime?.lastError,
      );
    } catch {
      /* ignore */
    }
  }

  function appendFinalLine(text) {
    const t = text.replace(/\s+/g, " ").trim();
    if (!t) return;
    const last = transcriptItems[transcriptItems.length - 1];
    if (last && last.text === t) return;
    transcriptItems.push({ name: MEET_TAB_TRANSCRIPT_LABEL, text: t });
    writeItemsToStorage();
  }

  function stopAll() {
    listening = false;
    writeItemsToStorage();
    setListeningUi(false);
    try {
      recognition?.abort();
    } catch {
      /* ignore */
    }
    recognition = null;
    speechTrack = null;

    try {
      audioSink.pause();
      audioSink.srcObject = null;
    } catch {
      /* ignore */
    }

    if (meetStream) {
      for (const tr of meetStream.getTracks()) {
        try {
          tr.stop();
        } catch {
          /* ignore */
        }
      }
    }
    meetStream = null;
  }

  stopMeetTabAudioIfActive = stopAll;

  function scheduleRecognitionRestart() {
    if (!listening || !speechTrack || speechTrack.readyState !== "live") return;
    window.setTimeout(() => {
      if (!listening || !speechTrack || speechTrack.readyState !== "live") return;
      if (!recognition) return;
      try {
        recognition.start(speechTrack);
      } catch {
        /* ignore */
      }
    }, 120);
  }

  function beginRecognitionOnTrack(track) {
    const rec = /** @type {SpeechRecognition} */ (new Recognition());
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const row = event.results[i];
        const piece = row[0]?.transcript?.trim() ?? "";
        if (row.isFinal) {
          appendFinalLine(piece);
        } else if (piece) {
          interim = interim ? `${interim} ${piece}` : piece;
        }
      }
      if (interim && sidebarStatus) {
        sidebarStatus.textContent = `Listening: ${interim}`;
        sidebarStatus.classList.remove("hidden");
      }
    };

    rec.onerror = (ev) => {
      const err = /** @type {SpeechRecognitionErrorEvent} */ (ev);
      if (err.error === "aborted" || err.error === "no-speech") return;
      if (sidebarStatus) {
        sidebarStatus.textContent = `Speech recognition: ${err.error}. If this persists, try stopping and starting again.`;
        sidebarStatus.classList.remove("hidden");
      }
    };

    rec.onend = () => {
      scheduleRecognitionRestart();
    };

    recognition = rec;
    try {
      rec.start(track);
    } catch (e) {
      recognition = null;
      if (sidebarStatus) {
        sidebarStatus.textContent =
          e instanceof TypeError
            ? "Could not start speech recognition on tab audio. Update Chrome to the latest version."
            : `Could not start speech recognition: ${e instanceof Error ? e.message : String(e)}`;
        sidebarStatus.classList.remove("hidden");
      }
      stopAll();
    }
  }

  btnStart.addEventListener("click", () => {
    if (listening) return;

    const major = chromiumMajorFromUa();
    if (!major || major < MIN_CHROME_FOR_TAB_SPEECH) {
      if (sidebarStatus) {
        sidebarStatus.textContent = major
          ? `Chrome ${MIN_CHROME_FOR_TAB_SPEECH}+ required for tab-audio speech (this build: ${major}).`
          : `Chrome ${MIN_CHROME_FOR_TAB_SPEECH}+ required; could not read browser version.`;
        sidebarStatus.classList.remove("hidden");
      }
      return;
    }

    if (!chrome.tabCapture?.getMediaStreamId || !chrome.tabs?.query) {
      if (sidebarStatus) {
        sidebarStatus.textContent = "Tab capture is not available (missing extension permissions).";
        sidebarStatus.classList.remove("hidden");
      }
      return;
    }

    btnStart.disabled = true;

    chrome.tabs.query({ url: SUPPORTED_MEETING_URL_PATTERNS }, (tabs) => {
      if (chrome.runtime.lastError) {
        btnStart.disabled = false;
        if (sidebarStatus) {
          sidebarStatus.textContent = chrome.runtime.lastError.message ?? "Could not query tabs.";
          sidebarStatus.classList.remove("hidden");
        }
        return;
      }

      const tab = tabs.find((t) => t.active) || tabs[0];
      if (!tab?.id) {
        btnStart.disabled = false;
        if (sidebarStatus) {
          sidebarStatus.textContent = `No supported meeting tab found. Open ${SUPPORTED_MEETING_APPS_TEXT} in a normal tab first.`;
          sidebarStatus.classList.remove("hidden");
        }
        return;
      }

      function attachCapturedStream(stream) {
        const track = stream.getAudioTracks()[0];
        if (!track || track.kind !== "audio") {
          for (const tr of stream.getTracks()) tr.stop();
          btnStart.disabled = false;
          if (sidebarStatus) {
            sidebarStatus.textContent = "Captured stream had no audio track.";
            sidebarStatus.classList.remove("hidden");
          }
          return;
        }

        meetStream = stream;
        speechTrack = track;

        audioSink.srcObject = stream;
        audioSink.play().catch(() => {});

        transcriptItems = [];
        setListeningUi(true);
        writeItemsToStorage();
        if (sidebarStatus) {
          sidebarStatus.textContent = "Listening…";
          sidebarStatus.classList.remove("hidden");
        }

        beginRecognitionOnTrack(track);
      }

      function failCapture(message) {
        btnStart.disabled = false;
        if (sidebarStatus) {
          sidebarStatus.textContent = message;
          sidebarStatus.classList.remove("hidden");
        }
      }

      chrome.tabs.getCurrent((consumerTab) => {
        /** @type {{ targetTabId: number, consumerTabId?: number }} */
        const idOpts = { targetTabId: tab.id };
        if (consumerTab?.id != null) idOpts.consumerTabId = consumerTab.id;

        chrome.tabCapture.getMediaStreamId(idOpts, (streamId) => {
          if (chrome.runtime.lastError) {
            failCapture(chrome.runtime.lastError.message || "Could not get tab capture id.");
            return;
          }
          if (!streamId) {
            failCapture("Tab capture returned an empty stream id.");
            return;
          }

          navigator.mediaDevices
            .getUserMedia({
              audio: {
                mandatory: {
                  chromeMediaSource: "tab",
                  chromeMediaSourceId: streamId,
                },
              },
              video: false,
            })
            .then(attachCapturedStream)
            .catch((e) => {
              failCapture(
                e instanceof Error
                  ? e.message
                  : "Could not open tab audio (getUserMedia). Try again or reload the meeting tab.",
              );
            });
        });
      });
    });
  });

  btnStop.addEventListener("click", () => {
    stopAll();
    if (sidebarStatus) {
      sidebarStatus.textContent = "Stopped.";
      sidebarStatus.classList.remove("hidden");
    }
  });
}

renderFromState();
initTranscriptFeed();
initMeetTabTranscription();
initRecruiterQuestionMenu();
initMeetingQuestionComposer();
