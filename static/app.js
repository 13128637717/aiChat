const form = document.getElementById("form");
const promptEl = document.getElementById("prompt");
const urlsInput = document.getElementById("image_urls");
const filesInput = document.getElementById("files");
const drop = document.getElementById("drop");
const thumbs = document.getElementById("thumbs");
const generateBtn = document.getElementById("generate");
const modeEl = document.getElementById("mode");
const gate = document.getElementById("gate");
const stage = document.getElementById("stage");
const empty = document.getElementById("empty");
const previewImg = document.getElementById("previewImg");
const previewVideo = document.getElementById("previewVideo");
const statusEl = document.getElementById("status");
const downloadEl = document.getElementById("download");
const errEl = document.getElementById("err");
const galleryEl = document.getElementById("gallery");
const imageSizes = document.getElementById("imageSizes");
const videoDur = document.getElementById("videoDur");
const studio = document.getElementById("studio");
const chatdesk = document.getElementById("chatdesk");
const chatNew = document.getElementById("chatNew");
const chatList = document.getElementById("chatList");
const chatMain = document.getElementById("chatMain");
const chatHero = document.getElementById("chatHero");
const chatModelBtn = document.getElementById("chatModelBtn");
const chatModels = document.getElementById("chatModels");
const chatBlurb = document.getElementById("chatBlurb");
const chatLog = document.getElementById("chatLog");
const chatInput = document.getElementById("chatInput");
const chatThink = document.getElementById("chatThink");
const chatAttachBtn = document.getElementById("chatAttachBtn");
const chatSend = document.getElementById("chatSend");
const chatBox = document.getElementById("chatBox");
const chatThumbs = document.getElementById("chatThumbs");
const chatErr = document.getElementById("chatErr");
const chatHints = document.getElementById("chatHints");
const chatFilesInput = document.getElementById("chatFiles");

const IMAGE_RATIOS = ["1:1", "3:4", "4:3", "16:9", "9:16", "2:3", "3:2", "21:9"];
const VIDEO_RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16"];
const CHAT_MODELS = [
  { id: "agnes-2.0-flash", name: "Agnes 2.0 Flash", blurb: "快速读图与多轮对话" },
  { id: "agnes-2.5-flash", name: "Agnes 2.5 Flash", blurb: "读图、改稿、多轮对话" },
  { id: "agnes-2.5-pro-alpha", name: "Agnes 2.5 Pro Alpha", blurb: "深度推理与长文分析" },
  { id: "agnes-2.5-pro", name: "Agnes 2.5 Pro", blurb: "旗舰推理，适合复杂任务" },
];

let selectedFiles = [];
let chatId = "";
let chatModel = "agnes-2.5-flash";
let chatThinking = false;
let chatMessages = [];
let chatFiles = [];
let chatAbort = null;

function currentKind() {
  return document.querySelector('input[name="kind"]:checked').value;
}

function selected(name) {
  const el = form.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : "";
}

function urlCount() {
  return urlsInput.value.split(/[\s,]+/).filter(Boolean).length;
}

function refCount() {
  return selectedFiles.length + urlCount();
}

function modeLabel(kind, n) {
  if (kind === "video") return n === 0 ? "文生视频" : n === 1 ? "图生视频" : "关键帧过渡";
  return n === 0 ? "文生图" : n === 1 ? "图生图" : "多图合成";
}

function syncFiles() {
  const dt = new DataTransfer();
  selectedFiles.forEach((file) => dt.items.add(file));
  filesInput.files = dt.files;
  thumbs.replaceChildren();
  selectedFiles.forEach((file) => {
    const img = document.createElement("img");
    img.alt = file.name;
    img.src = URL.createObjectURL(file);
    thumbs.appendChild(img);
  });
  drop.querySelector("p").textContent = selectedFiles.length
    ? `已选 ${selectedFiles.length} 张参考图`
    : "拖入或点击添加参考图";
  updateMode();
}

function setGateRatio(width, height) {
  if (!width || !height) return;
  gate.style.setProperty("--ar-w", String(width));
  gate.style.setProperty("--ar-h", String(height));
  gate.dataset.ratio = `${width}:${height}`;
}

function setGateFromControl() {
  const [width, height] = selected("ratio").split(":").map(Number);
  setGateRatio(width, height);
}

function fitGateTo(el) {
  const apply = () => {
    const width = el.naturalWidth || el.videoWidth;
    const height = el.naturalHeight || el.videoHeight;
    setGateRatio(width, height);
  };
  if (el.naturalWidth || el.videoWidth) apply();
  else {
    el.addEventListener("load", apply, { once: true });
    el.addEventListener("loadedmetadata", apply, { once: true });
  }
}

function updateMode() {
  const kind = currentKind();
  const n = refCount();
  modeEl.textContent = modeLabel(kind, n);
  if (!stage.classList.contains("has-media")) setGateFromControl();
}

function updateKind() {
  const kind = currentKind();
  const chat = kind === "chat";
  studio.hidden = chat;
  chatdesk.hidden = !chat;
  if (chat) {
    loadChatList();
    return;
  }
  const video = kind === "video";
  imageSizes.hidden = video;
  videoDur.hidden = !video;
  document.querySelectorAll("[data-image-only]").forEach((el) => {
    el.hidden = video;
  });
  const allowed = video ? VIDEO_RATIOS : IMAGE_RATIOS;
  if (!allowed.includes(selected("ratio"))) {
    form.querySelector('input[name="ratio"][value="16:9"]').checked = true;
  }
  promptEl.placeholder = video
    ? "主体、动作、场景、镜头运动、光线"
    : "主体、场景、风格、光照、构图";
  if (!stage.classList.contains("has-media") && !stage.classList.contains("busy")) {
    statusEl.textContent = video ? "agnes-video-v2.0" : "agnes-image-2.1-flash";
  }
  updateMode();
}

function setBusy(on) {
  stage.classList.toggle("busy", on);
  generateBtn.disabled = on;
  generateBtn.textContent = on ? "生成中" : "生成";
}

function setStatus(text, isError) {
  statusEl.textContent = text;
  errEl.hidden = !isError;
  errEl.textContent = isError ? text : "";
  if (isError) statusEl.textContent = "";
}

function showMedia(item) {
  stage.classList.add("has-media");
  empty.hidden = true;
  const isVideo = item.kind === "video";
  previewImg.classList.toggle("show", !isVideo);
  previewVideo.classList.toggle("show", isVideo);
  previewImg.hidden = isVideo;
  previewVideo.hidden = !isVideo;
  if (isVideo) {
    previewImg.removeAttribute("src");
    previewVideo.src = item.local;
    fitGateTo(previewVideo);
  } else {
    previewVideo.removeAttribute("src");
    previewImg.src = item.local || item.image;
    fitGateTo(previewImg);
  }
  downloadEl.hidden = false;
  downloadEl.href = item.local;
  downloadEl.download = item.name || item.saved_as || (isVideo ? "yingzao.mp4" : "yingzao.png");
  const bits = [item.saved_as || item.name, item.size, item.ratio, item.seconds && `${item.seconds}s`].filter(Boolean);
  statusEl.textContent = bits.join(" · ") || "已出片";
  galleryEl.querySelectorAll("button[data-local]").forEach((btn) => {
    btn.setAttribute("aria-current", btn.dataset.local === item.local ? "true" : "false");
  });
}

function parseError(payload, status) {
  const detail = payload.detail;
  if (Array.isArray(detail)) return detail.map((item) => item.msg || JSON.stringify(item)).join("；");
  return detail || `请求失败（${status}）`;
}

async function readJson(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(parseError(payload, response.status));
  return payload;
}

function collectFormData() {
  const data = new FormData();
  data.append("prompt", promptEl.value.trim());
  data.append("image_urls", urlsInput.value);
  data.append("ratio", selected("ratio"));
  selectedFiles.forEach((file) => data.append("files", file));
  if (currentKind() === "video") data.append("duration", selected("duration"));
  else data.append("size", selected("size"));
  return data;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimited(response, payload) {
  const detail = typeof payload.detail === "string" ? payload.detail.toLowerCase() : "";
  return response.status === 429 || detail.includes("rate limit");
}

async function pollVideo(videoId) {
  setStatus("排队中，15 秒后查询进度。");
  await sleep(15000);
  for (let i = 0; i < 80; i += 1) {
    const response = await fetch(`/api/videos/${encodeURIComponent(videoId)}`);
    const payload = await response.json().catch(() => ({}));
    if (isRateLimited(response, payload)) {
      setStatus("查询过快，一分钟后再查。");
      await sleep(60000);
      continue;
    }
    if (!response.ok) throw new Error(parseError(payload, response.status));
    if (payload.status === "queued") setStatus("排队中");
    else if (payload.status === "in_progress") setStatus(`生成中 ${payload.progress || 0}%`);
    else setStatus("生成中");
    if (payload.status === "completed") return payload;
    await sleep(15000);
  }
  throw new Error("等待超时。可缩短时长后再试。");
}

function renderGallery(items) {
  galleryEl.replaceChildren();
  if (!items.length) {
    const p = document.createElement("p");
    p.className = "empty-strip";
    p.textContent = "本机作品会排在这里";
    galleryEl.appendChild(p);
    return;
  }
  items.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.local = item.local;
    btn.dataset.kind = item.kind;
    btn.dataset.name = item.name;
    if (item.kind === "video") {
      const video = document.createElement("video");
      video.src = item.local;
      video.muted = true;
      video.playsInline = true;
      btn.appendChild(video);
    } else {
      const img = document.createElement("img");
      img.alt = item.name;
      img.src = item.local;
      btn.appendChild(img);
    }
    galleryEl.appendChild(btn);
  });
}

async function loadGallery() {
  try {
    const payload = await readJson(await fetch("/api/gallery"));
    renderGallery(payload.items || []);
  } catch {
    renderGallery([]);
  }
}

async function run() {
  const text = promptEl.value.trim();
  if (!text || generateBtn.disabled) return;
  stage.classList.remove("has-media");
  previewImg.classList.remove("show");
  previewVideo.classList.remove("show");
  previewImg.hidden = true;
  previewVideo.hidden = true;
  empty.hidden = false;
  downloadEl.hidden = true;
  setGateFromControl();
  setBusy(true);
  setStatus(currentKind() === "video" ? "正在创建任务" : "正在出图");
  try {
    if (currentKind() !== "video") {
      const payload = await readJson(await fetch("/api/generate", { method: "POST", body: collectFormData() }));
      payload.kind = "image";
      await loadGallery();
      showMedia(payload);
      statusEl.textContent = ["已出片", payload.saved_as, payload.size, payload.ratio].filter(Boolean).join(" · ");
      return;
    }
    const created = await readJson(await fetch("/api/videos", { method: "POST", body: collectFormData() }));
    const payload = await pollVideo(created.video_id);
    payload.kind = "video";
    payload.ratio = created.ratio;
    await loadGallery();
    showMedia(payload);
    statusEl.textContent = ["已出片", payload.saved_as, payload.size, payload.seconds && `${payload.seconds}s`].filter(Boolean).join(" · ");
  } catch (err) {
    setStatus(err.message || "生成失败", true);
  } finally {
    setBusy(false);
  }
}

document.querySelectorAll('input[name="kind"]').forEach((el) => el.addEventListener("change", updateKind));
drop.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    filesInput.click();
  }
});
form.querySelectorAll('input[name="ratio"]').forEach((el) => el.addEventListener("change", updateMode));
urlsInput.addEventListener("input", updateMode);

drop.addEventListener("click", () => filesInput.click());
drop.addEventListener("dragover", (event) => {
  event.preventDefault();
  drop.classList.add("hot");
});
drop.addEventListener("dragleave", () => drop.classList.remove("hot"));
drop.addEventListener("drop", (event) => {
  event.preventDefault();
  drop.classList.remove("hot");
  const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
  selectedFiles = selectedFiles.concat(files);
  syncFiles();
});
filesInput.addEventListener("change", () => {
  selectedFiles = selectedFiles.concat([...filesInput.files]);
  syncFiles();
});

galleryEl.addEventListener("click", (event) => {
  const btn = event.target.closest("button[data-local]");
  if (!btn) return;
  showMedia({
    kind: btn.dataset.kind,
    local: btn.dataset.local,
    name: btn.dataset.name,
    saved_as: btn.dataset.name,
  });
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  run();
});

promptEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    form.requestSubmit();
  }
});

function chatModelInfo(id) {
  return CHAT_MODELS.find((item) => item.id === id) || CHAT_MODELS[1];
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block.type === "text").map((block) => block.text || "").join("");
}

function contentImages(content) {
  if (!Array.isArray(content)) return [];
  return content
    .filter((block) => block.type === "image_url")
    .map((block) => block.image_url && block.image_url.url)
    .filter(Boolean);
}

function setChatError(text) {
  chatErr.hidden = !text;
  chatErr.textContent = text || "";
}

function setChatBusy(on) {
  chatSend.disabled = on;
  chatInput.disabled = on;
}

function abortChat() {
  if (chatAbort) {
    chatAbort.abort();
    chatAbort = null;
  }
  setChatBusy(false);
}

function syncChatModel() {
  const info = chatModelInfo(chatModel);
  chatModelBtn.textContent = info.name;
  chatBlurb.textContent = info.blurb;
  chatModels.querySelectorAll("button").forEach((btn) => {
    btn.setAttribute("aria-selected", btn.dataset.id === chatModel ? "true" : "false");
  });
}

function setChatThinking(on) {
  chatThinking = on;
  chatThink.setAttribute("aria-pressed", on ? "true" : "false");
}

function syncChatThumbs() {
  chatThumbs.replaceChildren();
  chatFiles.forEach((file, index) => {
    const img = document.createElement("img");
    img.alt = file.name;
    img.src = URL.createObjectURL(file);
    img.title = "点击移除";
    img.addEventListener("click", () => {
      chatFiles.splice(index, 1);
      syncChatThumbs();
    });
    chatThumbs.appendChild(img);
  });
}

function fileToDataUri(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function buildUserContent(text) {
  if (!chatFiles.length) return text;
  const parts = [{ type: "text", text: text || "请描述这张图。" }];
  for (const file of chatFiles) {
    parts.push({ type: "image_url", image_url: { url: await fileToDataUri(file) } });
  }
  return parts;
}

function setChatEmpty(empty) {
  chatMain.classList.toggle("is-empty", empty);
  chatHero.hidden = !empty;
  chatHints.hidden = !empty;
  chatLog.hidden = empty;
}

function renderChatLine(message) {
  const row = document.createElement("article");
  const fromUser = message.role === "user";
  row.className = fromUser ? "chat-line is-user" : "chat-line is-bot";
  const main = document.createElement("div");
  main.className = "chat-col";
  if (!fromUser) {
    const who = document.createElement("span");
    who.className = "chat-who";
    who.textContent = chatModelInfo(chatModel).name;
    main.appendChild(who);
  }
  const images = contentImages(message.content);
  if (images.length) {
    const pics = document.createElement("div");
    pics.className = "chat-pics";
    images.forEach((src) => {
      const img = document.createElement("img");
      img.alt = "附图";
      img.src = src;
      pics.appendChild(img);
    });
    main.appendChild(pics);
  }
  if (message.role === "assistant" && message.thinking) {
    const details = document.createElement("details");
    details.className = "chat-think";
    const summary = document.createElement("summary");
    summary.textContent = "思考";
    const pre = document.createElement("pre");
    pre.textContent = message.thinking;
    details.append(summary, pre);
    main.appendChild(details);
  }
  const body = document.createElement("p");
  body.className = "chat-body";
  body.textContent = contentText(message.content);
  main.appendChild(body);
  row.append(main);
  chatLog.appendChild(row);
  return { row, body, main };
}

function renderChat() {
  chatLog.replaceChildren();
  chatMessages.forEach(renderChatLine);
  setChatEmpty(!chatMessages.length);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function renderChatList(items) {
  chatList.replaceChildren();
  if (!items.length) {
    const p = document.createElement("p");
    p.className = "empty-strip";
    p.textContent = "还没有对话";
    chatList.appendChild(p);
    return;
  }
  items.forEach((item) => {
    const row = document.createElement("div");
    row.className = "chat-item";
    if (item.id === chatId) row.setAttribute("aria-current", "true");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.textContent = item.title || "新对话";
    open.addEventListener("click", () => openChat(item.id));
    const kill = document.createElement("button");
    kill.type = "button";
    kill.className = "kill";
    kill.setAttribute("aria-label", "删除");
    kill.textContent = "×";
    kill.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteChat(item.id);
    });
    row.append(open, kill);
    chatList.appendChild(row);
  });
}

async function loadChatList() {
  try {
    const payload = await readJson(await fetch("/api/chats"));
    renderChatList(payload.items || []);
  } catch {
    renderChatList([]);
  }
}

function resetChat() {
  abortChat();
  chatId = "";
  chatMessages = [];
  chatFiles = [];
  chatInput.value = "";
  setChatError("");
  syncChatThumbs();
  renderChat();
  loadChatList();
}

async function openChat(id) {
  abortChat();
  try {
    const payload = await readJson(await fetch(`/api/chats/${encodeURIComponent(id)}`));
    chatId = payload.id;
    chatMessages = payload.messages || [];
    chatModel = payload.model || chatModel;
    setChatThinking(Boolean(payload.thinking));
    chatFiles = [];
    chatInput.value = "";
    setChatError("");
    syncChatModel();
    syncChatThumbs();
    renderChat();
    loadChatList();
  } catch (err) {
    setChatError(err.message || "无法打开会话");
  }
}

async function deleteChat(id) {
  try {
    await readJson(await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" }));
    if (chatId === id) resetChat();
    else loadChatList();
  } catch (err) {
    setChatError(err.message || "删除失败");
  }
}

async function* readSSE(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split(/\r?\n\r?\n/);
    buf = parts.pop();
    for (const part of parts) {
      let event = "message";
      const dataLines = [];
      for (const line of part.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      const raw = dataLines.join("\n");
      let data = raw;
      try {
        data = JSON.parse(raw);
      } catch {
        data = raw;
      }
      yield { event, data };
    }
  }
}

async function sendChat() {
  const text = chatInput.value.trim();
  if ((!text && !chatFiles.length) || chatSend.disabled) return;
  abortChat();
  setChatError("");
  const content = await buildUserContent(text);
  const userMessage = { role: "user", content };
  chatMessages = [...chatMessages, userMessage];
  chatInput.value = "";
  chatFiles = [];
  syncChatThumbs();
  setChatEmpty(false);
  renderChatLine(userMessage);
  const assistant = { role: "assistant", content: "", thinking: "" };
  const live = renderChatLine(assistant);
  live.body.classList.add("chat-cursor");
  chatLog.scrollTop = chatLog.scrollHeight;
  setChatBusy(true);
  chatAbort = new AbortController();
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      signal: chatAbort.signal,
      body: JSON.stringify({
        chat_id: chatId,
        model: chatModel,
        thinking: chatThinking,
        messages: chatMessages.map((item) => ({ role: item.role, content: item.content })),
      }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(parseError(payload, response.status));
    }
    let thinkEl = null;
    for await (const event of readSSE(response)) {
      if (event.event === "meta" && event.data && event.data.chat_id) {
        chatId = event.data.chat_id;
      } else if (event.event === "thinking") {
        assistant.thinking += typeof event.data === "string" ? event.data : "";
        if (!thinkEl) {
          thinkEl = document.createElement("details");
          thinkEl.className = "chat-think";
          thinkEl.open = true;
          const summary = document.createElement("summary");
          summary.textContent = "思考";
          const pre = document.createElement("pre");
          thinkEl.append(summary, pre);
          live.main.insertBefore(thinkEl, live.body);
        }
        thinkEl.querySelector("pre").textContent = assistant.thinking;
      } else if (event.event === "token") {
        assistant.content += typeof event.data === "string" ? event.data : "";
        live.body.textContent = assistant.content;
      } else if (event.event === "error") {
        throw new Error(typeof event.data === "string" ? event.data : "对话失败");
      }
      chatLog.scrollTop = chatLog.scrollHeight;
    }
    live.body.classList.remove("chat-cursor");
    if (thinkEl) thinkEl.open = false;
    chatMessages = [...chatMessages, { role: "assistant", content: assistant.content, thinking: assistant.thinking }];
    await loadChatList();
  } catch (err) {
    live.body.classList.remove("chat-cursor");
    if (chatMessages[chatMessages.length - 1] === userMessage) chatMessages.pop();
    if (err.name === "AbortError") {
      renderChat();
      return;
    }
    chatInput.value = text;
    setChatError(err.message || "对话失败");
    renderChat();
  } finally {
    chatAbort = null;
    setChatBusy(false);
  }
}

function setupChat() {
  CHAT_MODELS.forEach((item) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.dataset.id = item.id;
    btn.textContent = item.name;
    btn.addEventListener("click", () => {
      chatModel = item.id;
      syncChatModel();
      chatModels.hidden = true;
      chatModelBtn.setAttribute("aria-expanded", "false");
    });
    li.appendChild(btn);
    chatModels.appendChild(li);
  });
  syncChatModel();
  chatModelBtn.addEventListener("click", () => {
    const open = chatModels.hidden;
    chatModels.hidden = !open;
    chatModelBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", (event) => {
    if (!chatModelBtn.contains(event.target) && !chatModels.contains(event.target)) {
      chatModels.hidden = true;
      chatModelBtn.setAttribute("aria-expanded", "false");
    }
  });
  chatThink.addEventListener("click", () => setChatThinking(!chatThinking));
  chatAttachBtn.addEventListener("click", () => chatFilesInput.click());
  chatFilesInput.addEventListener("change", () => {
    chatFiles = chatFiles.concat([...chatFilesInput.files]);
    chatFilesInput.value = "";
    syncChatThumbs();
  });
  chatBox.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  chatBox.addEventListener("drop", (event) => {
    event.preventDefault();
    const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
    chatFiles = chatFiles.concat(files);
    syncChatThumbs();
  });
  chatNew.addEventListener("click", resetChat);
  chatSend.addEventListener("click", sendChat);
  chatInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendChat();
    }
  });
  chatHints.addEventListener("click", (event) => {
    const btn = event.target.closest("button");
    if (!btn) return;
    chatInput.value = btn.textContent;
    chatInput.focus();
  });
}

updateKind();
loadGallery();
setupChat();
