"use strict";

const LANGUAGES = {
  en: { name: "영어", speech: "en" },
  ja: { name: "일본어", speech: "ja" },
  zh: { name: "중국어", speech: "zh-CN" },
  es: { name: "스페인어", speech: "es" },
  fr: { name: "프랑스어", speech: "fr" },
  de: { name: "독일어", speech: "de" },
};

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const elements = {
  sourceOptions: [...document.querySelectorAll(".source-option")],
  sourceLanguage: document.querySelector("#source-language"),
  targetLanguage: document.querySelector("#target-language"),
  addLanguage: document.querySelector("#add-language"),
  targetChips: document.querySelector("#target-chips"),
  systemSettings: document.querySelector("#system-settings"),
  systemMode: document.querySelector("#system-recognition-mode"),
  systemModeHint: document.querySelector("#system-mode-hint"),
  apiFields: document.querySelector("#api-fields"),
  sttEndpoint: document.querySelector("#stt-endpoint"),
  sttKey: document.querySelector("#stt-key"),
  audioConsent: document.querySelector("#audio-consent"),
  consent: document.querySelector("#translation-consent"),
  start: document.querySelector("#start-button"),
  stop: document.querySelector("#stop-button"),
  indicator: document.querySelector("#live-indicator"),
  status: document.querySelector("#live-status"),
  sessionTime: document.querySelector("#session-time"),
  captions: document.querySelector("#captions"),
  emptyState: document.querySelector("#empty-state"),
  copy: document.querySelector("#copy-button"),
  download: document.querySelector("#download-button"),
  footerHint: document.querySelector("#footer-hint"),
  audioLevel: document.querySelector(".audio-level"),
  settingsButton: document.querySelector("#settings-button"),
};

const state = {
  source: "microphone",
  targets: ["en"],
  recognition: null,
  active: false,
  stopping: false,
  startedAt: 0,
  elapsedBeforePause: 0,
  timer: null,
  stream: null,
  displayStream: null,
  recorder: null,
  meterContext: null,
  meterFrame: null,
  sequence: 0,
  entries: [],
  translationTasks: Promise.resolve(),
  systemStopRequested: false,
  systemRecognitionMode: null,
};

function showToast(message, type = "") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`.trim();
  toast.textContent = message;
  document.querySelector("#toast-region").append(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

function renderTargets() {
  elements.targetChips.replaceChildren();
  for (const language of state.targets) {
    const chip = document.createElement("span");
    chip.className = "target-chip";
    const label = document.createElement("span");
    label.textContent = LANGUAGES[language].name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", `${LANGUAGES[language].name} 번역 제거`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      state.targets = state.targets.filter((item) => item !== language);
      renderTargets();
    });
    chip.append(label, remove);
    elements.targetChips.append(chip);
  }
}

function updateSourceSelection(source) {
  state.source = source;
  for (const option of elements.sourceOptions) {
    const selected = option.dataset.source === source;
    option.classList.toggle("selected", selected);
    option.setAttribute("aria-pressed", String(selected));
  }
  elements.systemSettings.classList.toggle("hidden", source !== "system");
  if (source === "system") updateSystemMode();
  else elements.footerHint.textContent = "음성 입력을 시작하면 자막이 여기에 표시됩니다";
}

function updateSystemMode() {
  const usesApi = elements.systemMode.value === "api";
  elements.apiFields.classList.toggle("hidden", !usesApi);
  elements.systemModeHint.textContent = usesApi
    ? "공유 오디오를 5초 구간으로 설정한 STT API에 전송합니다. API 키와 제공자 요금이 적용됩니다."
    : "API 키는 필요하지 않습니다. 브라우저 온라인 음성 인식으로 처리하며, 브라우저가 오디오를 음성 인식 서비스로 보낼 수 있습니다. 오디오 트랙 인식은 일부 브라우저에서만 지원됩니다.";
  if (state.source === "system") {
    elements.footerHint.textContent = usesApi
      ? "공유한 PC 오디오를 설정한 STT API로 전송합니다"
      : "공유한 PC 오디오를 브라우저 음성 인식으로 처리합니다";
  }
}

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60).toString().padStart(2, "0");
  const secs = (seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

function updateClock() {
  const elapsed = state.elapsedBeforePause + Math.floor((Date.now() - state.startedAt) / 1000);
  elements.sessionTime.textContent = formatTime(elapsed);
}

function setActive(active) {
  state.active = active;
  if (active) state.stopping = false;
  elements.indicator.classList.toggle("active", active);
  elements.status.classList.toggle("active", active);
  elements.status.textContent = active ? "듣는 중" : "대기 중";
  elements.start.classList.toggle("hidden", active);
  elements.stop.classList.toggle("hidden", !active);
  elements.audioLevel.classList.toggle("active", active);
  elements.systemMode.disabled = active;
  elements.audioConsent.disabled = active;
  elements.sttEndpoint.disabled = active;
  elements.sttKey.disabled = active;
  if (active) {
    state.startedAt = Date.now();
    state.timer = window.setInterval(updateClock, 1000);
    updateClock();
  } else {
    window.clearInterval(state.timer);
    state.elapsedBeforePause = 0;
  }
}

function addCaption(text, language) {
  const cleanText = text.trim();
  if (!cleanText || state.stopping) return;
  elements.emptyState?.remove();
  const timestamp = formatTime(Math.floor((Date.now() - (state.startedAt || Date.now())) / 1000));
  const entry = {
    id: ++state.sequence,
    timestamp,
    text: cleanText,
    sourceLanguage: language,
    translations: {},
  };
  state.entries.push(entry);

  const article = document.createElement("article");
  article.className = "caption-entry";
  article.dataset.entryId = String(entry.id);
  const meta = document.createElement("div");
  meta.className = "caption-meta";
  const time = document.createElement("time");
  time.textContent = timestamp;
  const lang = document.createElement("span");
  lang.className = "caption-lang";
  lang.textContent = languageName(language);
  const original = document.createElement("div");
  original.className = "caption-original";
  original.textContent = cleanText;
  const translations = document.createElement("div");
  translations.className = "caption-translations";
  meta.append(time, lang);
  article.append(meta, original, translations);
  elements.captions.append(article);
  elements.captions.scrollTop = elements.captions.scrollHeight;
  elements.copy.disabled = false;
  elements.download.disabled = false;
  queueTranslations(entry, translations);
}

function languageName(code) {
  const option = [...elements.sourceLanguage.options].find((item) => item.value === code);
  return option?.textContent || code;
}

function queueTranslations(entry, container) {
  if (!state.targets.length || !elements.consent.checked) return;
  for (const target of state.targets) {
    if (target === sourceLanguageCode(entry.sourceLanguage)) continue;
    const line = document.createElement("div");
    line.className = "translation-line";
    const label = document.createElement("small");
    label.textContent = LANGUAGES[target].name;
    const text = document.createElement("span");
    text.className = "translation-pending";
    text.textContent = "번역 중…";
    line.append(label, text);
    container.append(line);
    state.translationTasks = state.translationTasks
      .then(() => translateText(entry, target))
      .then((translated) => {
        entry.translations[target] = translated;
        text.classList.remove("translation-pending");
        text.textContent = translated;
      })
      .catch((error) => {
        text.classList.remove("translation-pending");
        text.textContent = "번역 실패";
        text.title = error.message;
        showToast(`번역에 실패했습니다: ${error.message}`, "error");
      });
  }
}

function sourceLanguageCode(code) {
  return code.split("-")[0].toLowerCase();
}

async function translateText(entry, target) {
  const from = sourceLanguageCode(entry.sourceLanguage);
  const to = LANGUAGES[target].speech;
  const params = new URLSearchParams({
    q: entry.text,
    langpair: `${from}|${to}`,
  });
  const response = await fetch(`https://api.mymemory.translated.net/get?${params.toString()}`);
  if (!response.ok) throw new Error(`번역 서버 오류 (${response.status})`);
  const result = await response.json();
  if (result.responseStatus !== 200 || !result.responseData?.translatedText) {
    throw new Error(result.responseDetails || "번역 결과가 없습니다.");
  }
  return decodeHtml(result.responseData.translatedText);
}

function decodeHtml(value) {
  const textarea = document.createElement("textarea");
  textarea.innerHTML = value;
  return textarea.value;
}

function onRecognitionResult(event) {
  let finalText = "";
  for (let index = event.resultIndex; index < event.results.length; index += 1) {
    if (event.results[index].isFinal) finalText += event.results[index][0].transcript;
  }
  if (finalText.trim()) addCaption(finalText, elements.sourceLanguage.value);
}

function createRecognition(audioTrack = null) {
  if (!SpeechRecognition) {
    throw new Error("이 브라우저는 Web Speech 음성 인식을 지원하지 않습니다. 최신 Chrome 또는 Edge를 사용해 주세요.");
  }
  const recognition = new SpeechRecognition();
  recognition.lang = elements.sourceLanguage.value;
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.onresult = onRecognitionResult;
  recognition.onerror = (event) => {
    if (state.stopping || event.error === "aborted") return;
    const messages = {
      "not-allowed": "마이크 권한이 차단되었습니다. 주소 표시줄에서 마이크 권한을 허용해 주세요.",
      "service-not-allowed": "브라우저 음성 인식 서비스가 차단되었습니다.",
      "audio-capture": "마이크를 찾을 수 없습니다.",
      "network": "음성 인식 서비스에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.",
      "no-speech": "음성이 감지되지 않았습니다.",
    };
    if (event.error !== "no-speech") showToast(messages[event.error] || `음성 인식 오류: ${event.error}`, "error");
  };
  recognition.onend = () => {
    const shouldRestart = state.active && !state.stopping
      && (state.source === "microphone" || state.systemRecognitionMode === "browser-speech");
    if (shouldRestart) {
      try {
        if (audioTrack) recognition.start(audioTrack);
        else recognition.start();
      } catch { /* A start already in progress is harmless. */ }
    }
  };
  return recognition;
}

function setBusy(isBusy) {
  elements.start.disabled = isBusy;
  elements.start.querySelector("span").textContent = isBusy ? "연결 중…" : "자막 시작하기";
}

async function startMicrophone() {
  state.recognition = createRecognition();
  setActive(true);
  try {
    state.recognition.start();
    showToast("마이크 자막을 시작했습니다.", "success");
  } catch (error) {
    setActive(false);
    state.recognition = null;
    throw new Error(`음성 인식을 시작하지 못했습니다: ${error.message}`);
  }
}

function validateEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("올바른 STT API 주소를 입력해 주세요."); }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error("STT API 주소는 HTTPS 또는 localhost여야 합니다.");
  }
  return url.href;
}

async function startSystemAudio() {
  const mode = elements.systemMode.value;
  const apiKey = elements.sttKey.value.trim();
  let endpoint = "";
  if (mode === "api") {
    if (!apiKey) throw new Error("STT API 방식에는 API 키가 필요합니다.");
    endpoint = validateEndpoint(elements.sttEndpoint.value.trim());
    if (!window.MediaRecorder) throw new Error("이 브라우저에서는 오디오 녹음을 지원하지 않습니다.");
  } else if (!SpeechRecognition) {
    throw new Error("이 브라우저는 음성 인식을 지원하지 않습니다. 최신 Chrome 또는 Edge를 사용해 주세요.");
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("이 브라우저에서는 화면 오디오 공유를 지원하지 않습니다. 최신 Chrome 또는 Edge를 사용해 주세요.");
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  const audioTracks = stream.getAudioTracks();
  if (!audioTracks.length) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("공유된 화면에서 오디오가 없습니다. 공유 창에서 '탭 오디오 공유' 또는 '시스템 오디오 공유'를 선택해 주세요.");
  }

  state.displayStream = stream;
  state.stream = new MediaStream(audioTracks);
  state.systemStopRequested = false;
  audioTracks[0].addEventListener("ended", stopSession, { once: true });
  for (const track of stream.getVideoTracks()) {
    track.addEventListener("ended", stopSession, { once: true });
  }
  state.systemRecognitionMode = mode;
  if (mode === "browser-speech") {
    setActive(true);
    try {
      state.recognition = createRecognition(audioTracks[0]);
      state.recognition.start(audioTracks[0]);
    } catch (error) {
      state.recognition = null;
      state.systemRecognitionMode = null;
      setActive(false);
      throw new Error(`이 브라우저는 공유 오디오 트랙을 음성 인식에 전달하지 못했습니다. STT API 방식으로 전환해 주세요. (${error.message})`);
    }
    showToast("PC 오디오 공유를 시작했습니다. 브라우저 온라인 음성 인식이 사용됩니다.", "success");
    return;
  }
  setActive(true);
  showToast("PC 오디오 공유를 시작했습니다. 자막이 몇 초 늦게 표시될 수 있습니다.", "success");
  recordSystemChunk(endpoint, apiKey);
}

function recordSystemChunk(endpoint, apiKey) {
  if (!state.active || state.stopping || state.systemStopRequested) return;
  let recorder;
  try {
    const mimeType = preferredAudioMimeType();
    recorder = mimeType
      ? new MediaRecorder(state.stream, { mimeType })
      : new MediaRecorder(state.stream);
  } catch (error) {
    stopSession();
    showToast(`오디오 녹음을 시작하지 못했습니다: ${error.message}`, "error");
    return;
  }
  state.recorder = recorder;
  recorder.addEventListener("dataavailable", async (event) => {
    if (!event.data.size) return;
    try {
      const transcript = await transcribeChunk(event.data, endpoint, apiKey);
      if (transcript) addCaption(transcript, elements.sourceLanguage.value);
    } catch (error) {
      showToast(`PC 오디오 인식에 실패했습니다: ${error.message}`, "error");
    } finally {
      if (state.active && !state.stopping && !state.systemStopRequested) {
        recordSystemChunk(endpoint, apiKey);
      }
    }
  }, { once: true });
  recorder.start();
  window.setTimeout(() => {
    if (recorder.state === "recording") recorder.stop();
  }, 5000);
}

function preferredAudioMimeType() {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) || "";
}

async function transcribeChunk(blob, endpoint, apiKey) {
  const form = new FormData();
  const extension = blob.type.includes("mp4") ? "mp4" : "webm";
  form.append("file", blob, `audio.${extension}`);
  form.append("model", "whisper-1");
  form.append("language", elements.sourceLanguage.value.split("-")[0]);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!response.ok) {
    throw new Error(`STT 서버 오류 (${response.status})`);
  }
  const result = await response.json();
  return typeof result.text === "string" ? result.text : "";
}

async function startSession() {
  if (state.source === "system" && !elements.audioConsent.checked) {
    showToast("PC 오디오를 음성 인식 서비스로 보내려면 동의가 필요합니다.", "error");
    elements.audioConsent.focus();
    return;
  }
  if (state.targets.length && !elements.consent.checked) {
    showToast("번역 서비스로 텍스트를 전송하려면 동의가 필요합니다.", "error");
    elements.consent.focus();
    return;
  }
  setBusy(true);
  try {
    if (state.source === "system") await startSystemAudio();
    else await startMicrophone();
  } catch (error) {
    setActive(false);
    state.stream?.getTracks().forEach((track) => track.stop());
    state.displayStream?.getTracks().forEach((track) => track.stop());
    state.stream = null;
    state.displayStream = null;
    state.systemRecognitionMode = null;
    showToast(error.message, "error");
  } finally {
    setBusy(false);
  }
}

function stopSession() {
  if (state.stopping) return;
  state.stopping = true;
  state.active = false;
  state.systemStopRequested = true;
  if (state.recognition) {
    state.recognition.onend = null;
    state.recognition.onresult = null;
    state.recognition.onerror = null;
    try { state.recognition.stop(); } catch { /* Already stopped by the browser. */ }
    state.recognition = null;
  }
  if (state.recorder?.state === "recording") state.recorder.stop();
  state.stream?.getTracks().forEach((track) => track.stop());
  state.displayStream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  state.displayStream = null;
  state.systemRecognitionMode = null;
  if (state.meterFrame) cancelAnimationFrame(state.meterFrame);
  if (state.meterContext && state.meterContext.state !== "closed") state.meterContext.close();
  state.meterContext = null;
  setActive(false);
  showToast("자막을 종료했습니다.", "success");
}

function getTranscript() {
  return state.entries.map((entry) => {
    const translations = Object.entries(entry.translations)
      .map(([code, value]) => `  ${LANGUAGES[code].name}: ${value}`)
      .join("\n");
    return `[${entry.timestamp}] ${entry.text}${translations ? `\n${translations}` : ""}`;
  }).join("\n\n");
}

function copyTranscript() {
  const transcript = getTranscript();
  if (!transcript) return;
  navigator.clipboard.writeText(transcript)
    .then(() => showToast("자막을 클립보드에 복사했습니다.", "success"))
    .catch(() => showToast("복사할 수 없습니다. 브라우저 권한을 확인해 주세요.", "error"));
}

function downloadTranscript() {
  if (!state.entries.length) return;
  const content = `WEBVTT\n\n${state.entries.map((entry, index) => {
    const start = index === 0 ? 0 : parseTime(state.entries[index - 1].timestamp);
    const end = Math.max(start + 1, parseTime(entry.timestamp) + 3);
    const translations = Object.entries(entry.translations)
      .map(([code, value]) => `\n${LANGUAGES[code].name}: ${value}`)
      .join("");
    return `${index + 1}\n${toVttTime(start)} --> ${toVttTime(end)}\n${entry.text}${translations}`;
  }).join("\n\n")}\n`;
  const blob = new Blob([content], { type: "text/vtt;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `livelens-captions-${new Date().toISOString().slice(0, 10)}.vtt`;
  link.click();
  URL.revokeObjectURL(url);
}

function parseTime(value) {
  const [minutes, seconds] = value.split(":").map(Number);
  return minutes * 60 + seconds;
}

function toVttTime(seconds) {
  const hours = Math.floor(seconds / 3600).toString().padStart(2, "0");
  const minutes = Math.floor((seconds % 3600) / 60).toString().padStart(2, "0");
  const rest = (seconds % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}:${rest}.000`;
}

elements.sourceOptions.forEach((option) => {
  option.addEventListener("click", () => {
    if (state.active) {
      showToast("자막을 종료한 뒤 입력 방식을 바꿔 주세요.");
      return;
    }
    updateSourceSelection(option.dataset.source);
  });
});

elements.addLanguage.addEventListener("click", () => {
  const language = elements.targetLanguage.value;
  if (state.targets.includes(language)) {
    showToast(`${LANGUAGES[language].name}은(는) 이미 선택되어 있습니다.`);
    return;
  }
  state.targets.push(language);
  renderTargets();
});

elements.systemMode.addEventListener("change", updateSystemMode);
elements.start.addEventListener("click", startSession);
elements.stop.addEventListener("click", stopSession);
elements.copy.addEventListener("click", copyTranscript);
elements.download.addEventListener("click", downloadTranscript);
elements.settingsButton.addEventListener("click", () => {
  document.querySelector("#system-settings").scrollIntoView({ behavior: "smooth", block: "center" });
  if (state.source !== "system") updateSourceSelection("system");
});
elements.sourceLanguage.addEventListener("change", () => {
  if (state.active && (state.source === "microphone" || state.systemRecognitionMode === "browser-speech")) {
    stopSession();
    showToast("음성 언어를 변경했습니다. 자막을 다시 시작해 주세요.");
  }
});
window.addEventListener("beforeunload", () => {
  if (state.active) stopSession();
});

renderTargets();
updateSystemMode();
if (!SpeechRecognition) {
  document.querySelector("#browser-notice").textContent =
    "이 브라우저는 음성 인식을 지원하지 않습니다. 최신 Chrome 또는 Edge를 사용하거나 PC 오디오 모드에서 STT API를 설정해 주세요.";
}
