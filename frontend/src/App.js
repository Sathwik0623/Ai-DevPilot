import React, { useState, useRef, useEffect, useCallback, Suspense, lazy } from "react";

let MonacoEditor = null;
try {
  MonacoEditor = lazy(() =>
    import("@monaco-editor/react").catch(() => ({ default: () => null }))
  );
} catch (_) {}

// ⚠️ Change this to your Cloud Run URL after deploying new main.py
// Or set REACT_APP_WS_URL=ws://127.0.0.1:8000/ws in .env to use local server
const WS_URL =
  process.env.REACT_APP_WS_URL ||
  "ws://127.0.0.1:8000/ws";

const PERSONAS = {
  senior_dev:        { label: "👨‍💻 Senior Dev Copilot", description: "React · JS · Python · full-stack", accent: "#00ff88" },
  faang_interviewer: { label: "🎯 FAANG Interviewer",   description: "DSA · Java · SQL · Big O grilling", accent: "#ff7b72" },
  bug_hunter:        { label: "🐞 Bug Hunter",           description: "Real-time bug detection",          accent: "#ffcc00" },
};

function highlight(code) {
  if (!code) return "";
  const rules = [
    [/(\/\/[^\n]*)|(#[^\n]*)/g, "cm"],
    [/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g, "cs"],
    [/\b(def|class|return|if|else|elif|for|while|import|from|as|in|not|and|or|None|True|False|pass|break|continue|lambda|try|except|finally|with|yield|async|await|function|const|let|var|new|this|typeof|throw|catch|switch|case|export|extends|public|private|static|void|null|undefined)\b/g, "ck"],
    [/\b(\d+\.?\d*)\b/g, "cn"],
    [/([a-zA-Z_]\w*)\s*(?=\()/g, "cf"],
  ];
  let s = String(code).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  rules.forEach(([re, cls]) => { s = s.replace(re, m => `<span class="${cls}">${m}</span>`); });
  return s;
}

function stripFileComment(code) {
  const lines = (code || "").split("\n");
  if (/^(\/\/|#)\s*FILE:/i.test((lines[0] || "").trim()))
    return lines.slice(1).join("\n").trimStart();
  return code;
}

function extractFilePath(code) {
  const m = (code || "").match(/^(?:\/\/|#)\s*FILE:\s*(.+)/i);
  return m ? m[1].trim() : null;
}

function CodeBlock({ code, filePath, onApply }) {
  const [copied, setCopied] = useState(false);
  if (!code) return null;
  return (
    <div style={{ marginTop:8, borderRadius:8, overflow:"hidden", border:"1px solid rgba(0,255,136,0.3)", background:"#0a0e13" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"6px 12px", background:"rgba(0,255,136,0.07)", borderBottom:"1px solid rgba(0,255,136,0.15)" }}>
        <span style={{ fontSize:11, color:"#00ff88", textTransform:"uppercase", letterSpacing:1 }}>
          {filePath ? `📄 ${filePath}` : "generated code"}
        </span>
        <div style={{ display:"flex", gap:6 }}>
          {onApply && <button style={CB} onClick={() => onApply(code)}>⚡ Apply</button>}
          <button style={CB} onClick={() => { navigator.clipboard.writeText(code).then(() => setCopied(true)); setTimeout(() => setCopied(false), 2000); }}>
            {copied ? "✅ Copied!" : "📋 Copy"}
          </button>
        </div>
      </div>
      <pre style={{ margin:0, padding:"12px 14px", overflowX:"auto", fontSize:12, lineHeight:1.6, color:"#e6edf3", fontFamily:"'Courier New',monospace", background:"#0a0e13" }}
        dangerouslySetInnerHTML={{ __html: highlight(code) }} />
    </div>
  );
}

const CB = { background:"transparent", border:"1px solid rgba(0,255,136,0.4)", color:"#00ff88", borderRadius:5, padding:"3px 10px", fontSize:11, cursor:"pointer", fontFamily:"'Courier New',monospace" };

function FallbackEditor({ value, onChange }) {
  return (
    <textarea value={value} onChange={e => onChange(e.target.value)}
      style={{ width:"100%", height:"100%", background:"#1e1e1e", color:"#d4d4d4", fontFamily:"'Courier New',monospace", fontSize:13, border:"none", outline:"none", resize:"none", padding:16, boxSizing:"border-box" }}
      spellCheck={false} />
  );
}

// ─────────────────────────────────────────────────────────────────────────────
export default function App() {
  const [messages,        setMessages]    = useState([]);
  const [editorCode,      setEditorCode]  = useState("// Agent fixes appear here\n");
  const [isLive,          setIsLive]      = useState(false);
  const [status,          setStatus]      = useState("Disconnected");
  const [isMicMuted,      setIsMicMuted]  = useState(false);
  const [selectedPersona, setSelected]    = useState("senior_dev");
  const [activePersona,   setActive]      = useState(null);
  const [pendingCode,     setPendingCode] = useState(null);
  const [monacoReady,     setMonacoReady] = useState(false);
  const [debugLog,        setDebugLog]    = useState([]);  // shows raw WS events

  const videoRef   = useRef(null);
  const wsRef      = useRef(null);
  const audioCtx   = useRef(null);
  const audioQueue = useRef([]);
  const isPlaying  = useRef(false);
  const curSource  = useRef(null);
  const processor  = useRef(null);
  const inputSrc   = useRef(null);
  const frameTimer = useRef(null);
  const pingTimer  = useRef(null);
  const isMutedRef = useRef(false);
  const msgEnd     = useRef(null);
  const isSpeaking = useRef(false);
  const lastHash   = useRef(null);

  useEffect(() => { isMutedRef.current = isMicMuted; }, [isMicMuted]);
  useEffect(() => { msgEnd.current?.scrollIntoView({ behavior:"smooth" }); }, [messages]);

  useEffect(() => {
    const s = document.createElement("style");
    s.textContent = `
      html,body,#root{height:100%;margin:0;padding:0;}
      .cm{color:#8b949e;font-style:italic}.cs{color:#a5d6ff}
      .ck{color:#ff7b72;font-weight:bold}.cn{color:#79c0ff}.cf{color:#d2a8ff}
      @keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-6px)}}
      .tdot{display:inline-block;width:6px;height:6px;border-radius:50%;margin:0 2px;animation:bounce 1.2s infinite}
      .tdot:nth-child(2){animation-delay:.2s}.tdot:nth-child(3){animation-delay:.4s}
    `;
    document.head.appendChild(s);
    try { if (typeof require !== "undefined") { require.resolve("@monaco-editor/react"); setMonacoReady(true); } } catch(_) {}
    return () => document.head.removeChild(s);
  }, []);

  const dbg = (msg) => {
    console.log("[WS]", msg);
    setDebugLog(prev => [...prev.slice(-20), `${new Date().toLocaleTimeString()}: ${msg}`]);
  };

  // ── Audio ──────────────────────────────────────────────────────────────────
  const playNext = useCallback(() => {
    if (isPlaying.current || !audioQueue.current.length || !audioCtx.current) return;
    isPlaying.current = true; isSpeaking.current = true;
    const b64 = audioQueue.current.shift();
    try {
      const bin = atob(b64); const bytes = new Uint8Array(bin.length);
      for (let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
      const buf = audioCtx.current.createBuffer(1,bytes.length/2,24000);
      const ch = buf.getChannelData(0); const dv = new DataView(bytes.buffer);
      for (let i=0;i<ch.length;i++) ch[i]=dv.getInt16(i*2,true)/0x7FFF;
      const src = audioCtx.current.createBufferSource();
      src.buffer=buf; src.connect(audioCtx.current.destination); curSource.current=src;
      src.onended=()=>{ isPlaying.current=false; if(!audioQueue.current.length) isSpeaking.current=false; playNext(); };
      src.start();
    } catch(e){ isPlaying.current=false; isSpeaking.current=false; playNext(); }
  }, []);

  const interruptAudio = useCallback(() => {
    audioQueue.current=[];
    if(curSource.current){try{curSource.current.stop();}catch(_){} curSource.current=null;}
    isPlaying.current=false; isSpeaking.current=false;
  }, []);

  // ── Connect ────────────────────────────────────────────────────────────────
  const connectLive = async () => {
    try {
      const AC = window.AudioContext||window.webkitAudioContext;
      if(!audioCtx.current) audioCtx.current=new AC({sampleRate:16000});
      if(audioCtx.current.state==="suspended") await audioCtx.current.resume();
    } catch(e){ pushSys("⚠️ AudioContext: "+e.message); return; }

    let ws; try{ ws=new WebSocket(WS_URL); }catch(e){ pushSys("⚠️ WS error: "+e.message); return; }
    wsRef.current=ws;
    dbg("WebSocket created → "+WS_URL);

    ws.onopen=()=>{
      dbg("WS open — sending persona: "+selectedPersona);
      ws.send(JSON.stringify({persona:selectedPersona}));
      setStatus("Connecting…");
    };

    ws.onmessage=(event)=>{
      let data;
      try { data=JSON.parse(event.data); } catch(e){ dbg("JSON parse error: "+e.message); return; }

      // Log every non-audio event
      if(!data.audio) dbg("← "+JSON.stringify(data).slice(0,120));

      if(data.type==="pong") return;

      // ── session_ready ──────────────────────────────────────────────────
      if(data.action==="session_ready"){
        dbg("session_ready received ✅");
        setStatus("Connected — "+(PERSONAS[data.persona]?.label??data.persona));
        setActive(data.persona); setIsLive(true);
        startMic();
        if(videoRef.current?.srcObject) startScreenStream();
        pingTimer.current=setInterval(()=>{ if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:"ping"})); },20000);
        pushSys("✅ Connected. Speak or type — I can see your screen.");
        return;
      }

      if(data.action==="interrupt"){ interruptAudio(); return; }

      if(data.action==="turn_complete"){
        // Old server: turn_complete means user finished speaking (no STT available)
        // Add a mic indicator so user can see their turn was registered
        setMessages(prev => {
          const last = prev[prev.length - 1];
          // Don't add if last message was already a user bubble
          if (last && last.role === "user") return prev;
          return [...prev, { id: Date.now(), role: "user", text: "🎙 (voice)" }];
        });
        return;
      }

      // ── Audio ──────────────────────────────────────────────────────────
      if(data.audio){ audioQueue.current.push(data.audio); playNext(); return; }

      // ── user_text → blue bubble (what YOU said) ────────────────────────
      if(data.user_text){
        const t=(data.user_text||"").trim();
        dbg("user_text received: "+repr(t));
        if(!t) return;
        setMessages(prev=>[...prev,{id:Date.now(),role:"user",text:t}]);
        return;
      }

      // ── agent_text → green bubble (what AI said) ──────────────────────
      if(data.agent_text){
        const t=(data.agent_text||"").trim();
        dbg("agent_text received: "+repr(t));
        if(!t) return;
        setMessages(prev=>[...prev,{id:Date.now(),role:"ai",text:t}]);
        return;
      }

      // ── code_generated → code block in chat ───────────────────────────
      if(data.action==="code_generated"){
        const code=(data.code||"").trim();
        dbg("code_generated received: "+code.length+"c");
        if(!code) return;
        const fp=extractFilePath(code); const cc=stripFileComment(code);
        setPendingCode({code:cc,filePath:fp});
        setEditorCode(cc);
        setMessages(prev=>[...prev,{id:Date.now(),role:"code",code:cc,filePath:fp}]);
        return;
      }

      // ── transcript: what the old Cloud Run server sends ─────────────────
      // Filter out **Bold thinking** chunks, show real speech only
      if (data.transcript) {
        const t = (data.transcript || "").trim();
        // New server sends clean text — no filtering needed
        // (old Cloud Run sent thinking chunks, new local server does not)
        dbg("agent_text (transcript): " + t.slice(0, 60));
        setMessages(prev => [...prev, { id: Date.now(), role: "ai", text: t }]);
        return;
      }

      // ── code_generated from old server ────────────────────────────────────
      if (data.action === "code_generated") {
        const code = (data.code || "").trim();
        if (!code) return;
        const fp = extractFilePath(code); const cc = stripFileComment(code);
        setPendingCode({ code: cc, filePath: fp });
        setEditorCode(cc);
        setMessages(prev => [...prev, { id: Date.now(), role: "code", code: cc, filePath: fp }]);
        return;
      }

      dbg("⚠️ Unhandled: " + JSON.stringify(data).slice(0, 80));
    };

    ws.onclose=(e)=>{ dbg("WS closed: code="+e.code+" reason="+e.reason); disconnectAll(); };
    ws.onerror=(e)=>{ dbg("WS error: "+JSON.stringify(e)); setStatus("Connection error"); };
  };

  const repr = (s) => JSON.stringify(String(s||"").slice(0,60));

  // ── Mic ────────────────────────────────────────────────────────────────────
  const startMic=async()=>{
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      const ctx=audioCtx.current;
      inputSrc.current=ctx.createMediaStreamSource(stream);
      processor.current=ctx.createScriptProcessor(4096,1,1);
      processor.current.onaudioprocess=(e)=>{
        if(wsRef.current?.readyState!==WebSocket.OPEN) return;
        let d=e.inputBuffer.getChannelData(0);
        if(isMutedRef.current) d=new Float32Array(d.length);
        const pcm=new Int16Array(d.length);
        for(let i=0;i<d.length;i++) pcm[i]=Math.max(-1,Math.min(1,d[i]))*0x7FFF;
        const buf=new Uint8Array(pcm.buffer); let b="";
        for(let i=0;i<buf.byteLength;i++) b+=String.fromCharCode(buf[i]);
        wsRef.current.send(JSON.stringify({audio:btoa(b)}));
      };
      inputSrc.current.connect(processor.current);
      processor.current.connect(ctx.destination);
      dbg("Mic started ✅");
    }catch(e){ setStatus("Mic error: "+e.message); dbg("Mic error: "+e.message); }
  };

  const startScreenShare=async()=>{
    try{ const s=await navigator.mediaDevices.getDisplayMedia({video:true}); if(videoRef.current) videoRef.current.srcObject=s; if(isLive) startScreenStream(); }catch(_){}
  };

  const startScreenStream=()=>{
    clearInterval(frameTimer.current);
    frameTimer.current=setInterval(()=>{
      if(wsRef.current?.readyState!==WebSocket.OPEN||isSpeaking.current) return;
      const v=videoRef.current; if(!v?.videoWidth) return;
      const c=document.createElement("canvas"); c.width=v.videoWidth; c.height=v.videoHeight;
      c.getContext("2d").drawImage(v,0,0);
      const url=c.toDataURL("image/jpeg",0.8);
      const hash=url.slice(0,100); if(hash===lastHash.current) return;
      lastHash.current=hash; wsRef.current.send(JSON.stringify({image:url.split(",")[1]}));
    },3000);
  };

  const disconnectAll=()=>{
    clearInterval(frameTimer.current); clearInterval(pingTimer.current);
    if(processor.current){processor.current.disconnect();inputSrc.current?.disconnect();processor.current=null;inputSrc.current=null;}
    interruptAudio();
    if(audioCtx.current){audioCtx.current.close();audioCtx.current=null;}
    if(wsRef.current){wsRef.current.onclose=null;wsRef.current.close();wsRef.current=null;}
    setIsLive(false); setActive(null); setStatus("Disconnected");
  };

  // ── Send typed message ─────────────────────────────────────────────────────
  const sendText=()=>{
    const el=document.getElementById("copilot-input");
    const text=(el?.value||"").trim(); if(!text) return;
    el.value="";
    dbg("→ sending text: "+repr(text));
    if(wsRef.current?.readyState===WebSocket.OPEN){
      wsRef.current.send(JSON.stringify({text}));
    } else {
      pushSys("⚠️ Not connected — connect first");
    }
  };

  const applyToEditor=(code)=>{ setEditorCode(stripFileComment(code)); setPendingCode(null); pushSys("✅ Applied."); };
  const pushSys=(t)=>setMessages(prev=>[...prev,{id:Date.now(),role:"system",text:t}]);
  const accent=PERSONAS[activePersona??selectedPersona]?.accent??"#00ff88";

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div style={{background:"linear-gradient(135deg,#0a0a0f,#0d1b2a)",height:"100vh",color:"white",fontFamily:"'Courier New',monospace",fontSize:13,display:"flex",flexDirection:"column",overflow:"hidden"}}>

      {/* Header */}
      <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 20px",borderBottom:"1px solid rgba(255,255,255,0.07)",flexShrink:0,background:"rgba(0,0,0,0.3)"}}>
        <span style={{fontWeight:"bold",fontSize:15,letterSpacing:1}}>⚡ Dev Copilot</span>
        <span style={{width:9,height:9,borderRadius:"50%",display:"inline-block",background:isLive?accent:"#444",boxShadow:isLive?`0 0 7px ${accent}`:"none",transition:"all 0.3s"}}/>
        <span style={{fontSize:12,color:"#888"}}>{status}{isMicMuted?" · 🔇":""}</span>
      </div>

      {/* Controls */}
      <div style={{display:"flex",flexWrap:"wrap",gap:10,alignItems:"flex-end",padding:"10px 20px",borderBottom:"1px solid rgba(255,255,255,0.06)",flexShrink:0}}>
        {!isLive?(
          <div style={{display:"flex",flexDirection:"column",gap:4}}>
            <span style={{fontSize:11,color:"#555",textTransform:"uppercase",letterSpacing:1}}>AI Persona</span>
            <select value={selectedPersona} onChange={e=>setSelected(e.target.value)}
              style={{background:"#0d1117",color:"white",border:`1px solid ${accent}`,borderRadius:7,padding:"6px 12px",fontFamily:"inherit",fontSize:12,cursor:"pointer",minWidth:210}}>
              {Object.entries(PERSONAS).map(([k,p])=><option key={k} value={k}>{p.label}</option>)}
            </select>
            <span style={{fontSize:11,color:accent}}>{PERSONAS[selectedPersona].description}</span>
          </div>
        ):(
          <div style={{border:`1px solid ${accent}`,borderRadius:7,padding:"6px 14px",fontSize:12,fontWeight:"bold",color:accent}}>
            {PERSONAS[activePersona]?.label}
          </div>
        )}
        <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
          {!isLive
            ?<button style={{...BTN,background:accent,color:"#0a0a0a",fontWeight:"bold",border:"none"}} onClick={connectLive}>🎤 Connect</button>
            :<button style={{...BTN,background:"#ff4444",border:"none"}} onClick={disconnectAll}>🛑 Disconnect</button>
          }
          <button style={{...BTN,background:isMicMuted?"#ff9800":"#1e3a5f",opacity:isLive?1:0.4,border:"none"}} disabled={!isLive} onClick={()=>setIsMicMuted(m=>!m)}>
            {isMicMuted?"🔇 Unmute":"🎙 Mute"}
          </button>
          <button style={BTN} onClick={startScreenShare}>🖥 Screen</button>
          <button style={{...BTN,opacity:messages.length?1:0.4}} onClick={()=>{setMessages([]);setDebugLog([]);setPendingCode(null);}}>🗑 Clear</button>
        </div>
      </div>

      {/* Body */}
      <div style={{display:"flex",flex:1,overflow:"hidden"}}>

        {/* LEFT: chat panel */}
        <div style={{width:440,flexShrink:0,display:"flex",flexDirection:"column",borderRight:"1px solid rgba(255,255,255,0.07)",overflow:"hidden"}}>
          <video ref={videoRef} autoPlay muted style={{width:"100%",maxHeight:120,objectFit:"contain",background:"#000",borderBottom:"1px solid rgba(255,255,255,0.06)",flexShrink:0}}/>

          {/* Messages */}
          <div style={{flex:1,overflowY:"auto",padding:"14px 16px",display:"flex",flexDirection:"column",gap:4}}>
            {messages.length===0&&(
              <div style={{textAlign:"center",marginTop:50,color:"#333"}}>
                <div style={{fontSize:32,marginBottom:8}}>⚡</div>
                <div>Connect and speak or type</div>
              </div>
            )}

            {messages.map(msg=>{
              if(msg.role==="system") return(
                <div key={msg.id} style={{textAlign:"center",margin:"6px 0"}}>
                  <span style={{fontSize:11,color:"#444",fontStyle:"italic"}}>{msg.text}</span>
                </div>
              );

              if(msg.role==="code") return(
                <div key={msg.id} style={{marginBottom:12}}>
                  <div style={{fontSize:11,color:accent,marginBottom:4}}>🤖 Copilot</div>
                  <CodeBlock code={msg.code} filePath={msg.filePath} onApply={applyToEditor}/>
                </div>
              );

              if(msg.role==="user") return(
                <div key={msg.id} style={{display:"flex",justifyContent:"flex-end",marginBottom:10}}>
                  <div style={{maxWidth:"80%",display:"flex",flexDirection:"column",alignItems:"flex-end",gap:3}}>
                    <span style={{fontSize:11,color:"#58a6ff"}}>🧑‍💻 You</span>
                    <div style={{background:"rgba(88,166,255,0.15)",border:"1px solid rgba(88,166,255,0.3)",borderRadius:"18px 18px 4px 18px",padding:"10px 14px",lineHeight:1.6,color:"#e0e6ff",wordBreak:"break-word"}}>
                      {msg.text}
                    </div>
                  </div>
                </div>
              );

              if(msg.role==="ai") return(
                <div key={msg.id} style={{display:"flex",justifyContent:"flex-start",marginBottom:10}}>
                  <div style={{maxWidth:"80%",display:"flex",flexDirection:"column",alignItems:"flex-start",gap:3}}>
                    <span style={{fontSize:11,color:accent}}>🤖 Copilot</span>
                    <div style={{background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:"18px 18px 18px 4px",padding:"10px 14px",lineHeight:1.6,color:"#d0d0d0",wordBreak:"break-word"}}>
                      {msg.text}
                    </div>
                  </div>
                </div>
              );

              return null;
            })}
            <div ref={msgEnd}/>
          </div>

          {/* Debug log — shows raw WS events */}
          {debugLog.length>0&&(
            <div style={{maxHeight:100,overflowY:"auto",borderTop:"1px solid rgba(255,255,0,0.15)",background:"rgba(255,255,0,0.03)",padding:"6px 10px",flexShrink:0}}>
              <div style={{fontSize:10,color:"#666",marginBottom:3}}>🔍 WS DEBUG</div>
              {debugLog.map((l,i)=>(
                <div key={i} style={{fontSize:10,color:"#666",fontFamily:"monospace"}}>{l}</div>
              ))}
            </div>
          )}

          {/* Input */}
          <div style={{display:"flex",gap:6,padding:"10px 12px",borderTop:"1px solid rgba(255,255,255,0.07)",flexShrink:0,background:"rgba(0,0,0,0.2)"}}>
            <textarea id="copilot-input" rows={2}
              style={{flex:1,background:"#0d1117",border:"1px solid rgba(255,255,255,0.1)",borderRadius:10,color:"white",fontFamily:"inherit",fontSize:13,padding:"8px 12px",resize:"none",outline:"none"}}
              placeholder="Type a message or speak…"
              onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendText();}}}/>
            <button style={{...BTN,alignSelf:"flex-end",padding:"9px 16px",background:accent,color:"#0a0a0a",fontWeight:"bold",border:"none"}} onClick={sendText}>Send</button>
          </div>
        </div>

        {/* RIGHT: Code editor */}
        <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"7px 16px",borderBottom:"1px solid rgba(255,255,255,0.07)",flexShrink:0,background:"rgba(0,0,0,0.2)"}}>
            <span style={{color:"#555",fontSize:11,textTransform:"uppercase",letterSpacing:1}}>
              📝 Code Editor{pendingCode?.filePath?` · ${pendingCode.filePath}`:""}
            </span>
            {pendingCode&&(
              <button style={{...BTN,background:accent,color:"#0a0a0a",fontWeight:"bold",border:"none",fontSize:11,padding:"4px 12px"}} onClick={()=>applyToEditor(pendingCode.code)}>
                ⚡ Apply Latest Fix
              </button>
            )}
          </div>
          <div style={{flex:1,overflow:"hidden"}}>
            {monacoReady?(
              <Suspense fallback={<FallbackEditor value={editorCode} onChange={setEditorCode}/>}>
                <MonacoEditor height="100%" defaultLanguage="javascript" value={editorCode}
                  onChange={val=>setEditorCode(val||"")} theme="vs-dark"
                  options={{fontSize:13,minimap:{enabled:false},wordWrap:"on",automaticLayout:true,scrollBeyondLastLine:false}}/>
              </Suspense>
            ):(
              <FallbackEditor value={editorCode} onChange={setEditorCode}/>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const BTN={padding:"6px 14px",borderRadius:7,border:"1px solid rgba(255,255,255,0.1)",background:"#1a1a2e",color:"white",fontFamily:"'Courier New',monospace",fontSize:12,cursor:"pointer"};