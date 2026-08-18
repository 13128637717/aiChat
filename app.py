from __future__ import annotations

import base64
import json
import os
import re
import time
import uuid
from collections.abc import AsyncIterable
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlparse

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

load_dotenv()

IMAGE_URL = "https://apihub.agnes-ai.com/v1/images/generations"
VIDEO_URL = "https://apihub.agnes-ai.com/v1/videos"
VIDEO_STATUS_URL = "https://apihub.agnes-ai.com/agnesapi"
IMAGE_MODEL = "agnes-image-2.1-flash"
VIDEO_MODEL = "agnes-video-v2.0"
IMAGE_SIZES = {"1K", "2K", "3K", "4K"}
IMAGE_RATIOS = {"1:1", "3:4", "4:3", "16:9", "9:16", "2:3", "3:2", "21:9"}
VIDEO_SIZES = {
    "16:9": (1152, 768),
    "4:3": (1152, 864),
    "1:1": (768, 768),
    "3:4": (864, 1152),
    "9:16": (768, 1152),
}
VIDEO_DURATIONS = {
    "3": (81, 24),
    "5": (121, 24),
    "10": (241, 24),
    "18": (441, 24),
}
IMAGE_TIMEOUT = 300.0
VIDEO_CREATE_TIMEOUT = 60.0
CHAT_URL = "https://apihub.agnes-ai.com/v1/chat/completions"
CHAT_TIMEOUT = httpx.Timeout(300.0, connect=30.0)
CHAT_MODELS = {
    "agnes-2.0-flash": "Agnes 2.0 Flash",
    "agnes-2.5-flash": "Agnes 2.5 Flash",
    "agnes-2.5-pro-alpha": "Agnes 2.5 Pro Alpha",
    "agnes-2.5-pro": "Agnes 2.5 Pro",
}
CHAT_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
GALLERY_LIMIT = 40
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
VIDEO_EXTS = {".mp4", ".webm"}
MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}

ROOT = Path(__file__).resolve().parent
OUTPUT_DIR = ROOT / "output"
CHATS_DIR = ROOT / "chats"
STATIC_DIR = ROOT / "static"

OUTPUT_DIR.mkdir(exist_ok=True)
CHATS_DIR.mkdir(exist_ok=True)

app = FastAPI(title="映造")
app.mount("/output", StaticFiles(directory=OUTPUT_DIR), name="output")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def api_key() -> str:
    key = os.getenv("AGNES_API_KEY", "").strip()
    if not key:
        raise HTTPException(status_code=500, detail="未配置 AGNES_API_KEY，请复制 .env.example 为 .env 并填入密钥")
    return key


def auth_headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {api_key()}",
        "Content-Type": "application/json",
    }


def parse_urls(raw: str) -> list[str]:
    if not raw.strip():
        return []
    urls: list[str] = []
    for part in re.split(r"[\s,]+", raw.strip()):
        parsed = urlparse(part)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise HTTPException(status_code=400, detail=f"参考图 URL 必须是可访问的 http/https 地址：{part}")
        urls.append(part)
    return urls


async def file_to_data_uri(upload: UploadFile) -> str:
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=400, detail=f"空文件：{upload.filename}")
    suffix = Path(upload.filename or "").suffix.lower()
    mime = upload.content_type if upload.content_type and upload.content_type.startswith("image/") else MIME_BY_EXT.get(suffix, "image/png")
    encoded = base64.b64encode(content).decode("ascii")
    return f"data:{mime};base64,{encoded}"


async def collect_refs(image_urls: str, files: list[UploadFile]) -> list[str]:
    refs = parse_urls(image_urls)
    for upload in files:
        if upload.filename:
            refs.append(await file_to_data_uri(upload))
    return refs


def require_prompt(prompt: str) -> str:
    prompt = prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="请填写提示词")
    return prompt


def mode_from_count(n: int) -> str:
    if n == 0:
        return "t2i"
    if n == 1:
        return "i2i"
    return "compose"


def video_mode_from_count(n: int) -> str:
    if n == 0:
        return "t2v"
    if n == 1:
        return "i2v"
    return "keyframes"


async def save_image(client: httpx.AsyncClient, url: str | None, b64_json: str | None) -> str:
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    if b64_json:
        path = OUTPUT_DIR / f"{stamp}.png"
        path.write_bytes(base64.b64decode(b64_json))
        return path.name
    if url:
        ext = Path(urlparse(url).path).suffix.lower()
        if ext not in IMAGE_EXTS:
            ext = ".png"
        response = await client.get(url, timeout=60.0)
        response.raise_for_status()
        path = OUTPUT_DIR / f"{stamp}{ext}"
        path.write_bytes(response.content)
        return path.name
    raise HTTPException(status_code=502, detail="接口未返回可用图像")


async def save_video(client: httpx.AsyncClient, url: str, video_id: str) -> str:
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", video_id)[:40]
    path = OUTPUT_DIR / f"{stamp}_{safe_id}.mp4"
    response = await client.get(url, timeout=120.0)
    response.raise_for_status()
    path.write_bytes(response.content)
    return path.name


def localize_error(message: str) -> str:
    text = (message or "").strip()
    lower = text.lower()
    if "unable to generate this content" in lower:
        return "当前内容无法生成，请修改提示词后再试。"
    if "video queue is full" in lower:
        return "视频队列已满，请稍后再试。"
    return text


def error_detail(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return localize_error(response.text or f"Agnes 返回 HTTP {response.status_code}")
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict) and error.get("message"):
            return localize_error(str(error["message"]))
        if isinstance(error, str) and error:
            return localize_error(error)
        if body.get("message"):
            return localize_error(str(body["message"]))
    return localize_error(response.text or f"Agnes 返回 HTTP {response.status_code}")


def task_error_message(body: dict) -> str:
    error = body.get("error")
    if isinstance(error, dict) and error.get("message"):
        return localize_error(str(error["message"]))
    if isinstance(error, str) and error:
        return localize_error(error)
    return "视频生成失败"


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str | list[Any]


class ChatRequest(BaseModel):
    model: str
    messages: list[ChatMessage] = Field(min_length=1)
    chat_id: str = ""
    thinking: bool = False


def chat_path(chat_id: str) -> Path:
    if not CHAT_ID_RE.match(chat_id):
        raise HTTPException(status_code=400, detail="会话 ID 无效")
    return CHATS_DIR / f"{chat_id}.json"


def message_text(content: str | list[Any]) -> str:
    if isinstance(content, str):
        return content.strip()
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for block in content:
        if isinstance(block, str):
            parts.append(block)
        elif isinstance(block, dict) and block.get("type") == "text":
            parts.append(str(block.get("text") or ""))
    return "".join(parts).strip()


def chat_title(messages: list[dict]) -> str:
    for item in messages:
        if item.get("role") == "user":
            text = message_text(item.get("content") or "")
            if text:
                return text[:24]
    return "新对话"


def validate_image_url(url: str) -> str:
    url = url.strip()
    if url.startswith("data:image/") and ";base64," in url:
        return url
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(status_code=400, detail="图像须为公网 URL 或本地图片")
    return url


def normalize_content(content: str | list[Any]) -> str | list[dict]:
    if isinstance(content, str):
        if not content.strip():
            raise HTTPException(status_code=400, detail="请填写对话内容")
        return content
    if not isinstance(content, list) or not content:
        raise HTTPException(status_code=400, detail="消息内容格式无效")
    blocks: list[dict] = []
    has_text = False
    has_image = False
    for block in content:
        if not isinstance(block, dict):
            raise HTTPException(status_code=400, detail="消息内容格式无效")
        kind = block.get("type")
        if kind == "text":
            text = str(block.get("text") or "")
            blocks.append({"type": "text", "text": text})
            if text.strip():
                has_text = True
        elif kind == "image_url":
            image = block.get("image_url")
            url = image.get("url") if isinstance(image, dict) else None
            if not url:
                raise HTTPException(status_code=400, detail="图像缺少地址")
            blocks.append({"type": "image_url", "image_url": {"url": validate_image_url(str(url))}})
            has_image = True
        else:
            raise HTTPException(status_code=400, detail="不支持的消息内容类型")
    if not has_text and not has_image:
        raise HTTPException(status_code=400, detail="请填写对话内容")
    if not has_text:
        blocks.insert(0, {"type": "text", "text": "请描述这张图。"})
    return blocks


def normalize_messages(items: list[ChatMessage]) -> list[dict]:
    messages: list[dict] = []
    for item in items:
        messages.append({"role": item.role, "content": normalize_content(item.content)})
    if not any(item["role"] == "user" for item in messages):
        raise HTTPException(status_code=400, detail="至少需要一条用户消息")
    return messages


def agnes_messages(messages: list[dict]) -> list[dict]:
    return [{"role": item["role"], "content": item["content"]} for item in messages]


def load_chat(chat_id: str) -> dict:
    path = chat_path(chat_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="会话不存在")
    try:
        body = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=500, detail="会话文件无法读取") from exc
    if not isinstance(body, dict):
        raise HTTPException(status_code=500, detail="会话文件无法读取")
    return body


def save_chat(record: dict) -> None:
    path = chat_path(record["id"])
    path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")


def delta_text(delta: dict, *keys: str) -> str:
    for key in keys:
        value = delta.get(key)
        if isinstance(value, str) and value:
            return value
        if isinstance(value, dict):
            text = value.get("content") or value.get("text")
            if text:
                return str(text)
        if isinstance(value, list):
            parts = []
            for block in value:
                if isinstance(block, str):
                    parts.append(block)
                elif isinstance(block, dict):
                    parts.append(str(block.get("text") or block.get("content") or ""))
            joined = "".join(parts)
            if joined:
                return joined
    return ""


def sse(event: str, data: Any) -> ServerSentEvent:
    return ServerSentEvent(event=event, data=data)


def prepare_chat(body: ChatRequest) -> tuple[str, dict, dict]:
    if body.model not in CHAT_MODELS:
        raise HTTPException(status_code=400, detail=f"模型仅支持 {', '.join(CHAT_MODELS)}")
    messages = normalize_messages(body.messages)
    chat_id = body.chat_id.strip() or uuid.uuid4().hex
    record = {
        "id": chat_id,
        "title": chat_title(messages),
        "model": body.model,
        "thinking": body.thinking,
        "updated_at": int(time.time()),
        "messages": messages,
    }
    payload: dict[str, Any] = {
        "model": body.model,
        "messages": agnes_messages(messages),
        "stream": True,
    }
    if body.thinking:
        payload["chat_template_kwargs"] = {"enable_thinking": True}
    return chat_id, record, payload


async def relay_chat(chat_id: str, record: dict, payload: dict) -> AsyncIterable[ServerSentEvent]:
    yield sse("meta", {"chat_id": chat_id})
    answer = ""
    thinking = ""
    async with httpx.AsyncClient(timeout=CHAT_TIMEOUT) as client:
        try:
            async with client.stream("POST", CHAT_URL, headers=auth_headers(), json=payload) as response:
                if response.status_code != 200:
                    await response.aread()
                    yield sse("error", error_detail(response))
                    return
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        break
                    if not raw:
                        continue
                    try:
                        chunk = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(chunk, dict) and chunk.get("error"):
                        yield sse("error", localize_error(error_detail_from_body(chunk)))
                        return
                    choices = chunk.get("choices") if isinstance(chunk, dict) else None
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    thought = delta_text(delta, "reasoning_content", "reasoning")
                    token = delta_text(delta, "content")
                    if thought:
                        thinking += thought
                        yield sse("thinking", thought)
                    if token:
                        answer += token
                        yield sse("token", token)
        except httpx.TimeoutException:
            yield sse("error", "对话超时，请稍后重试")
            return
        except httpx.HTTPError:
            yield sse("error", "无法连接 Agnes，请稍后重试")
            return
    assistant: dict[str, Any] = {"role": "assistant", "content": answer}
    if thinking:
        assistant["thinking"] = thinking
    record["messages"] = [*record["messages"], assistant]
    record["updated_at"] = int(time.time())
    save_chat(record)
    yield sse("done", True)


def error_detail_from_body(body: dict) -> str:
    error = body.get("error")
    if isinstance(error, dict) and error.get("message"):
        return str(error["message"])
    if isinstance(error, str) and error:
        return error
    if body.get("message"):
        return str(body["message"])
    return "对话失败"


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/gallery")
async def gallery() -> dict:
    items: list[dict] = []
    for path in OUTPUT_DIR.iterdir():
        if not path.is_file():
            continue
        ext = path.suffix.lower()
        if ext in VIDEO_EXTS:
            kind = "video"
        elif ext in IMAGE_EXTS:
            kind = "image"
        else:
            continue
        items.append({
            "kind": kind,
            "name": path.name,
            "local": f"/output/{path.name}",
            "mtime": int(path.stat().st_mtime),
        })
    items.sort(key=lambda item: item["mtime"], reverse=True)
    return {"items": items[:GALLERY_LIMIT]}


@app.get("/api/chats")
async def chat_list() -> dict:
    items: list[dict] = []
    for path in CHATS_DIR.glob("*.json"):
        try:
            body = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(body, dict) or not body.get("id"):
            continue
        items.append({
            "id": body["id"],
            "title": body.get("title") or "新对话",
            "model": body.get("model") or "",
            "updated_at": int(body.get("updated_at") or path.stat().st_mtime),
        })
    items.sort(key=lambda item: item["updated_at"], reverse=True)
    return {"items": items}


@app.get("/api/chats/{chat_id}")
async def chat_get(chat_id: str) -> dict:
    return load_chat(chat_id)


@app.delete("/api/chats/{chat_id}")
async def chat_delete(chat_id: str) -> dict:
    path = chat_path(chat_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="会话不存在")
    path.unlink()
    return {"ok": True}


def prepared_chat(body: ChatRequest) -> tuple[str, dict, dict]:
    api_key()
    return prepare_chat(body)


@app.post("/api/chat", response_class=EventSourceResponse)
async def chat(
    prepared: Annotated[tuple[str, dict, dict], Depends(prepared_chat)],
) -> AsyncIterable[ServerSentEvent]:
    chat_id, record, payload = prepared
    async for event in relay_chat(chat_id, record, payload):
        yield event


@app.post("/api/generate")
async def generate(
    prompt: str = Form(...),
    size: str = Form(...),
    ratio: str = Form(...),
    image_urls: str = Form(""),
    files: list[UploadFile] = File(default=[]),
) -> dict:
    prompt = require_prompt(prompt)
    if size not in IMAGE_SIZES:
        raise HTTPException(status_code=400, detail=f"清晰度仅支持 {', '.join(sorted(IMAGE_SIZES))}")
    if ratio not in IMAGE_RATIOS:
        raise HTTPException(status_code=400, detail=f"画幅仅支持 {', '.join(IMAGE_RATIOS)}")

    refs = await collect_refs(image_urls, files)
    extra_body: dict = {"response_format": "url"}
    if refs:
        extra_body["image"] = refs

    payload = {
        "model": IMAGE_MODEL,
        "prompt": prompt,
        "size": size,
        "ratio": ratio,
        "extra_body": extra_body,
    }

    async with httpx.AsyncClient(timeout=IMAGE_TIMEOUT) as client:
        try:
            response = await client.post(IMAGE_URL, headers=auth_headers(), json=payload)
        except httpx.TimeoutException as exc:
            raise HTTPException(status_code=504, detail="生成超时，请稍后重试") from exc

        if response.status_code != 200:
            raise HTTPException(status_code=response.status_code, detail=error_detail(response))

        body = response.json()
        items = body.get("data") or []
        if not items:
            raise HTTPException(status_code=502, detail="接口未返回图像")

        item = items[0]
        url = item.get("url")
        b64_json = item.get("b64_json")
        try:
            saved_as = await save_image(client, url, b64_json)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail="图像已生成，但保存到本地失败") from exc

    image = url or (f"data:image/png;base64,{b64_json}" if b64_json else f"/output/{saved_as}")
    return {
        "kind": "image",
        "image": image,
        "local": f"/output/{saved_as}",
        "saved_as": saved_as,
        "mode": mode_from_count(len(refs)),
        "size": size,
        "ratio": ratio,
        "revised_prompt": item.get("revised_prompt"),
    }


@app.post("/api/videos")
async def create_video(
    prompt: str = Form(...),
    ratio: str = Form(...),
    duration: str = Form(...),
    image_urls: str = Form(""),
    files: list[UploadFile] = File(default=[]),
) -> dict:
    prompt = require_prompt(prompt)
    if ratio not in VIDEO_SIZES:
        raise HTTPException(status_code=400, detail=f"画幅仅支持 {', '.join(VIDEO_SIZES)}")
    if duration not in VIDEO_DURATIONS:
        raise HTTPException(status_code=400, detail=f"时长仅支持 {', '.join(VIDEO_DURATIONS)} 秒")

    width, height = VIDEO_SIZES[ratio]
    num_frames, frame_rate = VIDEO_DURATIONS[duration]
    refs = await collect_refs(image_urls, files)

    payload: dict = {
        "model": VIDEO_MODEL,
        "prompt": prompt,
        "width": width,
        "height": height,
        "num_frames": num_frames,
        "frame_rate": frame_rate,
    }
    if len(refs) == 1:
        payload["image"] = refs[0]
    elif len(refs) >= 2:
        payload["extra_body"] = {"image": refs, "mode": "keyframes"}

    async with httpx.AsyncClient(timeout=VIDEO_CREATE_TIMEOUT) as client:
        try:
            response = await client.post(VIDEO_URL, headers=auth_headers(), json=payload)
        except httpx.TimeoutException as exc:
            raise HTTPException(status_code=504, detail="创建视频任务超时，请稍后重试") from exc

    if response.status_code != 200:
        raise HTTPException(status_code=response.status_code, detail=error_detail(response))

    body = response.json()
    video_id = body.get("video_id") or body.get("task_id") or body.get("id")
    if not video_id:
        raise HTTPException(status_code=502, detail="接口未返回 video_id")

    return {
        "kind": "video",
        "video_id": video_id,
        "task_id": body.get("task_id") or body.get("id"),
        "status": body.get("status") or "queued",
        "progress": body.get("progress") or 0,
        "mode": video_mode_from_count(len(refs)),
        "seconds": body.get("seconds"),
        "size": body.get("size"),
        "ratio": ratio,
        "duration": duration,
    }


@app.get("/api/videos/{video_id}")
async def video_status(video_id: str) -> dict:
    params = {"video_id": video_id, "model_name": VIDEO_MODEL}
    async with httpx.AsyncClient(timeout=60.0) as client:
        try:
            response = await client.get(VIDEO_STATUS_URL, headers=auth_headers(), params=params)
        except httpx.TimeoutException as exc:
            raise HTTPException(status_code=504, detail="查询视频任务超时，请稍后重试") from exc

        if response.status_code == 429 or "rate limit" in error_detail(response).lower():
            raise HTTPException(status_code=429, detail="video status query rate limit exceeded")
        if response.status_code != 200:
            raise HTTPException(status_code=response.status_code, detail=error_detail(response))

        body = response.json()
        status = body.get("status") or ""
        progress = body.get("progress") or 0
        result = {
            "kind": "video",
            "video_id": body.get("video_id") or video_id,
            "task_id": body.get("task_id") or body.get("id"),
            "status": status,
            "progress": progress,
            "seconds": body.get("seconds"),
            "size": body.get("size"),
        }

        if status == "failed":
            raise HTTPException(status_code=400, detail=task_error_message(body))

        if status != "completed":
            return result

        url = body.get("url") or (body.get("metadata") or {}).get("url")
        if not url:
            raise HTTPException(status_code=502, detail="任务已完成，但未返回视频地址")
        try:
            saved_as = await save_video(client, url, video_id)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail="视频已生成，但保存到本地失败") from exc

    result.update({
        "video": url,
        "local": f"/output/{saved_as}",
        "saved_as": saved_as,
    })
    return result
