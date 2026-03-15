"""
Lists all available models then tests the best one for code generation.
Run: python test_api.py
"""
import os
from dotenv import load_dotenv
load_dotenv()
from google import genai
from google.genai import types

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

print("Listing available models...\n")
try:
    models = client.models.list()
    for m in models:
        if "generate" in str(getattr(m, "supported_actions", "") or "").lower() or "generateContent" in str(getattr(m, "supported_generation_methods", "") or ""):
            print(f"  {m.name}")
except Exception as e:
    print(f"Error listing: {e}")

# Try models in order of preference
CANDIDATES = [
    "gemini-2.0-flash-lite",
    "gemini-2.0-flash-exp",
    "gemini-1.5-flash-latest",
    "gemini-1.5-flash-002",
    "gemini-1.5-pro-latest",
    "gemini-2.5-flash",
]

print("\nTrying models...\n")
for model in CANDIDATES:
    try:
        resp = client.models.generate_content(
            model=model,
            contents="Write a Python two_sum hash map solution. Code only.",
            config=types.GenerateContentConfig(max_output_tokens=200, temperature=0.1),
        )
        if resp.text:
            print(f"✅ WORKS: {model}")
            print(f"   Sample: {resp.text.strip()[:80]}")
            print(f"\n👉 Use this model: {model}")
            break
    except Exception as e:
        err = str(e)[:80]
        print(f"❌ {model}: {err}")