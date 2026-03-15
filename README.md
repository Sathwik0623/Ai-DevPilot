# ⚡ Live Dev Copilot

A real-time, multimodal AI pair programmer built for the Google GenAI Hackathon. Dev Copilot uses the Gemini Live API to see your screen and talk to you in real-time, helping you squash bugs, optimize logic, and prep for FAANG interviews.

## 🚀 Features
* **Real-Time Voice:** ultra-low latency conversational coding using `gemini-2.0-flash`.
* **Screen Vision:** Shares your IDE screen via WebRTC/WebSockets so the Copilot sees exactly what you see.
* **Dual Personas:** Switch between a helpful "Senior Dev" and a strict "FAANG Interviewer".
* **Seamless Interruption:** Powered by Gemini's native barge-in capabilities.

## 🏗️ Architecture
* **Frontend:** React.js capturing raw `audio/pcm` and screen frames.
* **Backend:** FastAPI managing asynchronous WebSockets.
* **Cloud:** Deployed on **Google Cloud Run** to handle scalable, real-time streaming.
* **AI:** `google-genai` SDK using the Live API.

## 💻 Local Setup
1. Clone the repository.
2. Add your `GEMINI_API_KEY` to a `.env` file in the backend directory.
3. Install backend requirements: `pip install -r requirements.txt`
4. Run the backend: `uvicorn main:app --reload`
5. Install frontend dependencies: `npm install`
6. Start the React app: `npm start`
