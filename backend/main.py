import asyncio, os, json, base64, sys, re
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])

@app.get("/")
def root(): return {"status": "ok", "version": "v15"}

@app.on_event("startup")
async def startup():
    print("\n🚀 Dev Copilot v15")

# ── Personas ──────────────────────────────────────────────────────────────────
PERSONA_PROMPTS = {
    "senior_dev": """You are a senior full-stack developer voice assistant.
STRICT RULES:
- Speak ONLY in 1-2 short conversational sentences.
- NEVER say "I'm now", "I've", "I'm focusing", "My current", "I'm analyzing".
- NEVER narrate your thinking process.
- When asked for code: say "Here is the fix:" then STOP. Don't describe it.
- Example good response: "The bug is a missing colon on line 4. Here is the fix:"
- Example bad response: "I'm now implementing the optimized solution using a hash map..."
""",
    "faang_interviewer": """You are a FAANG technical interviewer.
Ask one sharp Socratic question per turn. Max 2 sentences. No thinking narration.""",
    "bug_hunter": """You are a bug hunter. State: file, line, bug, fix. One sentence max.""",
}

LIVE_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025"
TEXT_MODEL  = "gemini-2.5-flash"

# Thinking pattern — text that is internal reasoning, not spoken reply
THINKING_RE = re.compile(
    r'^\*\*[^*]+\*\*'           # **Bold Title**
    r"|^I'?m (now|currently|focusing|analyzing|zeroing|working|implementing|delivering|preparing|realizing|clarifying)"
    r"|^I'?ve (been|now|identified|homed|taken|zeroed|clearly|confirmed|noted|verified|determined|prepared)"
    r"|^My (current|plan|approach|goal|focus|next)"
    r"|^Let me (now|first|clarify|explain|provide|share)"
    r"|^This (will|should|means|involves|is)"
    r"|^It (seems|appears|looks)"
)


def is_thinking(text: str) -> bool:
    return bool(THINKING_RE.match(text.strip()))


async def generate_code(history: list, persona: str) -> str:
    """Call Text API once for code. Returns raw code string."""
    history_str = "\n".join(
        f"{'User' if m['role']=='user' else 'Assistant'}: {m['content']}"
        for m in history[-10:]
    )
    prompt = (
        f"You are: {PERSONA_PROMPTS.get(persona, PERSONA_PROMPTS['senior_dev'])}\n\n"
        f"Conversation:\n{history_str}\n\n"
        "Write the complete requested code.\n"
        "RULES:\n"
        "- Line 1 MUST be: // FILE: filename.js  OR  # FILE: filename.py\n"
        "- Complete working code only.\n"
        "- No explanation. No markdown fences.\n"
        "Output ONLY the raw code."
    )
    for attempt in range(3):
        try:
            r = await asyncio.to_thread(
                client.models.generate_content,
                model=TEXT_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(temperature=0.1, max_output_tokens=4096),
            )
            raw = re.sub(r'^```[\w]*\n?|\n?```$', '', (r.text or "").strip()).strip()
            print(f"📦 Code: {len(raw)}c — {repr(raw[:80])}")
            return raw if len(raw) > 20 else ""
        except Exception as e:
            if "429" in str(e):
                wait = 60 * (attempt + 1)
                print(f"⚠️ Rate limit — waiting {wait}s")
                await asyncio.sleep(wait)
            else:
                print(f"❌ Code gen: {e}")
                return ""
    return ""


CODE_TRIGGERS = {"code", "fix", "write", "implement", "generate", "solution",
                 "function", "class", "show me", "give me", "optimized", "optimise"}


@app.websocket("/ws")
async def ws_endpoint(websocket: WebSocket):
    await websocket.accept()
    print("\n🔌 Connected")
    stop    = asyncio.Event()
    history = []

    try:
        init    = json.loads(await asyncio.wait_for(websocket.receive_text(), timeout=10.0))
        persona = init.get("persona", "senior_dev")
        print(f"🎭 {persona}")

        cfg = types.LiveConnectConfig(
            response_modalities=["AUDIO"],
            system_instruction=types.Content(parts=[
                types.Part(text=PERSONA_PROMPTS.get(persona, PERSONA_PROMPTS["senior_dev"]))
            ]),
        )

        async with client.aio.live.connect(model=LIVE_MODEL, config=cfg) as session:
            print("🎙️ Live open")
            await websocket.send_text(json.dumps({"action": "session_ready", "persona": persona}))

            async def from_client():
                try:
                    while not stop.is_set():
                        try:
                            raw = await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
                        except asyncio.TimeoutError:
                            continue

                        msg = json.loads(raw)
                        if msg.get("type") == "ping":
                            await websocket.send_text(json.dumps({"type": "pong"}))
                            continue

                        if "text" in msg:
                            txt = msg["text"].strip()
                            if not txt: continue
                            print(f"\n💬 {repr(txt)}")
                            history.append({"role": "user", "content": txt})
                            await websocket.send_text(json.dumps({"user_text": txt}))
                            await session.send_client_content(
                                turns=types.Content(role="user", parts=[types.Part(text=txt)]),
                                turn_complete=True)
                            if any(k in txt.lower() for k in CODE_TRIGGERS):
                                asyncio.create_task(_send_code())
                            continue

                        if "audio" in msg:
                            await session.send_realtime_input(
                                audio=types.Blob(mime_type="audio/pcm;rate=16000",
                                                 data=base64.b64decode(msg["audio"])))
                        if "image" in msg:
                            await session.send_realtime_input(
                                media=types.Blob(mime_type="image/jpeg",
                                                 data=base64.b64decode(msg["image"])))
                except WebSocketDisconnect:
                    print("\n❌ Disconnected")
                except Exception as e:
                    print(f"\n❌ from_client: {e}")
                finally:
                    stop.set()

            async def _send_code():
                code = await generate_code(history, persona)
                if code and not stop.is_set():
                    try:
                        await websocket.send_text(json.dumps({"action": "code_generated", "code": code}))
                    except Exception as e:
                        print(f"❌ send code: {e}")

            async def from_gemini():
                # Per-turn accumulators
                spoken_parts = []   # non-thinking text
                all_parts    = []   # everything (fallback)

                try:
                    while not stop.is_set():
                        got = False
                        async for resp in session.receive():
                            got = True
                            if stop.is_set(): return

                            sc = resp.server_content
                            if sc is None: continue

                            if getattr(sc, "interrupted", False):
                                spoken_parts.clear(); all_parts.clear()
                                try: await websocket.send_text(json.dumps({"action": "interrupt"}))
                                except: stop.set(); return

                            if getattr(sc, "turn_complete", False):
                                # Show voice indicator
                                try:
                                    await websocket.send_text(json.dumps({"user_text": "🎙 (voice)"}))
                                except: stop.set(); return

                                # Build reply from spoken parts; fall back to cleaned all_parts
                                candidates = spoken_parts if spoken_parts else all_parts
                                reply = " ".join(candidates).strip()
                                reply = re.sub(r'\*+([^*]+)\*+', r'\1', reply).strip()

                                if reply:
                                    print(f"🗣️ Reply: {repr(reply[:100])}")
                                    history.append({"role": "assistant", "content": reply})
                                    if len(history) > 40: history.pop(0)
                                    try:
                                        await websocket.send_text(json.dumps({"agent_text": reply}))
                                    except: stop.set(); return

                                    # Auto-trigger code gen if agent mentioned code/fix
                                    reply_lower = reply.lower()
                                    if any(k in reply_lower for k in ("here is the fix", "here is the code",
                                           "optimized version", "updated code", "solution below")):
                                        asyncio.create_task(_send_code())

                                spoken_parts.clear(); all_parts.clear()

                                try: await websocket.send_text(json.dumps({"action": "turn_complete"}))
                                except: stop.set(); return
                                break

                            if not sc.model_turn: continue

                            for part in sc.model_turn.parts:
                                if part.inline_data and part.inline_data.data:
                                    try:
                                        await websocket.send_text(json.dumps({
                                            "audio": base64.b64encode(part.inline_data.data).decode()
                                        }))
                                    except: stop.set(); return

                                if part.text:
                                    t = part.text.strip()
                                    if not t: continue
                                    # Clean markdown from text
                                    cleaned = re.sub(r'\*+([^*]+)\*+', r'\1', t).strip()
                                    # Remove **Title** prefix if present
                                    cleaned = re.sub(r'^\*\*[^*]+\*\*\s*', '', cleaned).strip()
                                    if cleaned:
                                        all_parts.append(cleaned)
                                    if not is_thinking(t):
                                        if cleaned:
                                            spoken_parts.append(cleaned)
                                        print(f"🗣️ [spoken] {repr(cleaned[:60])}")
                                    else:
                                        print(f"🧠 [thinking] {repr(t[:50])}")

                        if not got:
                            print("\n⚠️ Stream ended")
                            stop.set(); return
                        if not stop.is_set():
                            await asyncio.sleep(0.05)

                except Exception as e:
                    if not stop.is_set(): print(f"\n❌ from_gemini: {e}")
                finally:
                    stop.set()

            await asyncio.gather(from_client(), from_gemini(), return_exceptions=True)

    except asyncio.TimeoutError:
        print("❌ Timeout")
    except Exception as e:
        print(f"❌ {e}")
    finally:
        try: await websocket.close()
        except: pass
        print("🔒 Closed")