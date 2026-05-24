/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useRef, useEffect, ChangeEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Mic, 
  MicOff, 
  Upload, 
  FileText, 
  Sparkles, 
  History, 
  CheckCircle2, 
  AlertCircle,
  MessageSquare,
  Target,
  Zap,
  Brain,
  ArrowRight
} from 'lucide-react';

// --- Types ---
interface InterviewResponse {
  conciseBestAnswer: string;
  expandedAnswer: string;
  keyTalkingPoints: string[];
  suggestedTone: string;
  possibleFollowUpQuestions: string[];
  confidenceScore: number;
}

interface TranscriptItem {
  id: string;
  text: string;
  isInterviewer: boolean;
  timestamp: Date;
  analysis?: InterviewResponse;
}

// --- App ---

export default function App() {
  const [setupDone, setSetupDone] = useState(false);
  const [isLive, setIsLive] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [resumeLoaded, setResumeLoaded] = useState(false);
  const [jdLoaded, setJdLoaded] = useState(false);
  const [jdText, setJdText] = useState("");
  const [jdMode, setJdMode] = useState<'text' | 'upload'>('text');
  const [transcripts, setTranscripts] = useState<TranscriptItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<TranscriptItem | null>(null);
  const [mode, setMode] = useState('balanced');
  const [isUploading, setIsUploading] = useState(false);
  const [sessionId] = useState(() => Math.random().toString(36).substring(7));

  const scrollRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Auto-scroll transcripts
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcripts]);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>, type: 'resume' | 'jd') => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append('sessionId', sessionId);
    if (type === 'resume') formData.append('resume', file);
    else formData.append('jobDescription', file);

    try {
      const res = await fetch('/api/upload-context', {
        method: 'POST',
        body: formData,
      });
      if (res.ok) {
        if (type === 'resume') setResumeLoaded(true);
        else setJdLoaded(true);
      }
    } catch (err) {
      console.error('Upload failed', err);
    } finally {
      setIsUploading(false);
    }
  };

  const handleInitialize = async () => {
    if (!resumeLoaded) return;
    if (jdMode === 'text' && jdText.length < 50) return;
    if (jdMode === 'upload' && !jdLoaded) return;

    if (jdMode === 'text') {
      setIsUploading(true);
      const formData = new FormData();
      formData.append('sessionId', sessionId);
      formData.append('jobDescriptionText', jdText);

      try {
        const res = await fetch('/api/upload-context', {
          method: 'POST',
          body: formData,
        });
        if (res.ok) {
          setSetupDone(true);
        }
      } catch (err) {
        console.error('Initialization failed', err);
      } finally {
        setIsUploading(false);
      }
    } else {
      setSetupDone(true);
    }
  };

  const toggleLive = async () => {
    if (isLive) {
      setIsLive(false);
      wsRef.current?.close();
      if (audioCtxRef.current) {
        audioCtxRef.current.close();
      }
      return;
    }

    try {
      setIsRequestingPermission(true);
      console.log('[MIC] Requesting access...');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      console.log('[MIC] Access granted');
      setIsLive(true);

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${location.host}/api/live`);
      wsRef.current = ws;

      const audioCtx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      
      source.connect(processor);
      processor.connect(audioCtx.destination);

      processor.onaudioprocess = (e) => {
        if (ws.readyState === WebSocket.OPEN) {
          const inputData = e.inputBuffer.getChannelData(0);
          const pcmData = new Int16Array(inputData.length);
          for (let i = 0; i < inputData.length; i++) {
            pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
          }
          
          const uint8Array = new Uint8Array(pcmData.buffer);
          let binary = '';
          for (let i = 0; i < uint8Array.byteLength; i++) {
            binary += String.fromCharCode(uint8Array[i]);
          }
          const base64 = btoa(binary);
          ws.send(JSON.stringify({ audio: base64 }));
        }
      };

      ws.onmessage = async (event) => {
        const msg = JSON.parse(event.data);
        if (msg.transcription) {
          addTranscript(msg.transcription, true);
        }
      };

    } catch (err) {
      console.error('Microphone access denied', err);
      setIsLive(false);
    } finally {
      setIsRequestingPermission(false);
    }
  };

  const addTranscript = async (text: string, isInterviewer: boolean) => {
    const id = Math.random().toString(36).substring(7);
    const newItem: TranscriptItem = {
      id,
      text,
      isInterviewer,
      timestamp: new Date(),
    };

    setTranscripts(prev => [...prev, newItem]);

    if (isInterviewer) {
      analyzeQuestion(text, id);
    }
  };

  const analyzeQuestion = async (text: string, id: string) => {
    try {
      const res = await fetch('/api/generate-response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: text,
          history: transcripts.slice(-5).map(t => ({ text: t.text, isInterviewer: t.isInterviewer })),
          mode,
          sessionId
        }),
      });
      const analysis = await res.json();
      
      setTranscripts(prev => prev.map(t => t.id === id ? { ...t, analysis } : t));
    } catch (err) {
      console.error('Analysis failed', err);
    }
  };

  if (!setupDone) {
    return (
      <div className="min-h-screen bg-[#050505] text-white flex flex-col items-center justify-center p-6 bg-[radial-gradient(circle_at_center,rgba(255,100,0,0.05),transparent)]">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-xl w-full space-y-12 z-10"
        >
          <div className="flex flex-col items-center text-center space-y-4">
            <div className="w-20 h-20 bg-orange-500 rounded-3xl flex items-center justify-center shadow-2xl shadow-orange-500/20 relative">
              <Sparkles className="w-10 h-10 text-white" />
              <div className="absolute inset-0 bg-white/20 rounded-3xl animate-pulse" />
            </div>
            <div className="space-y-2">
              <h1 className="text-5xl font-bold tracking-tight">AI Interview Copilot</h1>
              <p className="text-white/40 text-lg">Your cognitive edge. Ground yourself before going live.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8">
            {/* Resume Upload - Step 1 */}
            <motion.div 
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              className={`p-8 rounded-3xl border-2 transition-all group ${resumeLoaded ? 'bg-green-500/10 border-green-500/30' : 'bg-white/5 border-white/10 hover:border-orange-500/30'}`}
            >
              <div className="flex flex-col md:flex-row items-center gap-6">
                <div className={`p-4 rounded-2xl ${resumeLoaded ? 'bg-green-500 text-white' : 'bg-white/5 group-hover:bg-orange-500 transition-colors'}`}>
                  {resumeLoaded ? <CheckCircle2 className="w-8 h-8" /> : <Upload className="w-8 h-8" />}
                </div>
                <div className="flex-1 text-center md:text-left">
                  <h3 className="font-bold text-xl">{resumeLoaded ? 'CV Analyzed' : 'Upload Resume'}</h3>
                  <p className="text-sm text-white/30">Your experience is the engine's primary context.</p>
                </div>
                {!resumeLoaded && (
                  <label className="cursor-pointer px-6 py-3 bg-white text-black font-bold rounded-xl hover:bg-white/90 transition-all">
                    SELECT FILE
                    <input type="file" className="hidden" onChange={(e) => handleFileUpload(e, 'resume')} />
                  </label>
                )}
              </div>
            </motion.div>

            {/* Job Description - Step 2 */}
            <motion.div 
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.1 }}
              className={`p-8 rounded-3xl border-2 transition-all flex flex-col gap-6 bg-white/5 ${ (jdMode === 'text' && jdText.length > 50) || (jdMode === 'upload' && jdLoaded) ? 'border-green-500/30' : 'border-white/10'}`}
            >
              <div className="flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className={`p-3 rounded-2xl ${(jdMode === 'text' && jdText.length > 50) || (jdMode === 'upload' && jdLoaded) ? 'bg-green-500 text-white' : 'bg-white/5 text-white/40'}`}>
                    <FileText className="w-6 h-6" />
                  </div>
                  <h3 className="font-bold text-xl">Job Description</h3>
                </div>
                
                <div className="flex bg-black/40 p-1 rounded-xl border border-white/5">
                  <button 
                    onClick={() => setJdMode('text')}
                    className={`px-4 py-1.5 rounded-lg text-xs font-bold tracking-widest transition-all ${jdMode === 'text' ? 'bg-white/10 text-white' : 'text-white/20'}`}
                  >
                    PASTE TEXT
                  </button>
                  <button 
                    onClick={() => setJdMode('upload')}
                    className={`px-4 py-1.5 rounded-lg text-xs font-bold tracking-widest transition-all ${jdMode === 'upload' ? 'bg-white/10 text-white' : 'text-white/20'}`}
                  >
                    UPLOAD PDF
                  </button>
                </div>
              </div>

              <AnimatePresence mode="wait">
                {jdMode === 'text' ? (
                  <motion.div
                    key="text"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className="space-y-4"
                  >
                    <textarea 
                      placeholder="Paste the job description here (Role, Responsibilities, Requirements)..."
                      className="w-full min-h-[160px] bg-black/40 border border-white/5 rounded-2xl p-4 outline-none focus:border-orange-500/30 transition-all text-sm text-white/80 placeholder:text-white/10 resize-none"
                      value={jdText}
                      onChange={(e) => setJdText(e.target.value)}
                    />
                    <div className="flex items-center justify-between px-2">
                       <span className="text-[10px] uppercase tracking-widest text-white/20 font-bold">Minimum 50 chars required</span>
                       <span className={`text-[10px] font-bold ${jdText.length > 50 ? 'text-green-500' : 'text-orange-500/50'}`}>{jdText.length} Chars</span>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="upload"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className="flex flex-col items-center justify-center p-12 border-2 border-dashed border-white/5 rounded-3xl bg-black/20"
                  >
                    {jdLoaded ? (
                      <div className="flex flex-col items-center gap-4">
                        <div className="p-4 bg-green-500 rounded-full">
                          <CheckCircle2 className="w-8 h-8 text-white" />
                        </div>
                        <p className="text-sm font-bold text-green-500">JD SUCCESSFULLY ANALYZED</p>
                        <button 
                          onClick={() => setJdLoaded(false)}
                          className="text-[10px] font-bold text-white/20 hover:text-white transition-colors"
                        >
                          REPLACE FILE
                        </button>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center gap-4 cursor-pointer group">
                        <div className="p-4 bg-white/5 rounded-2xl group-hover:bg-orange-500 transition-all">
                          <Upload className="w-8 h-8" />
                        </div>
                        <div className="text-center">
                          <p className="text-sm font-bold">DROP JD PDF HERE</p>
                          <p className="text-[10px] text-white/20 mt-1 uppercase tracking-widest font-black">OR CLICK TO BROWSE</p>
                        </div>
                        <input type="file" className="hidden" onChange={(e) => handleFileUpload(e, 'jd')} />
                      </label>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </div>

          <motion.button 
            initial={{ opacity: 0 }}
            animate={{ opacity: resumeLoaded && ((jdMode === 'text' && jdText.length > 50) || (jdMode === 'upload' && jdLoaded)) ? 1 : 0.2 }}
            disabled={!resumeLoaded || (jdMode === 'text' ? jdText.length < 50 : !jdLoaded) || isUploading}
            onClick={handleInitialize}
            className="w-full py-5 bg-white text-black font-black text-xl rounded-2xl flex items-center justify-center gap-3 hover:translate-y-[-2px] hover:shadow-2xl transition-all disabled:opacity-20 disabled:cursor-not-allowed group"
          >
            {isUploading ? (
              <div className="w-6 h-6 border-2 border-black border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                INITIALIZE CO-PILOT
                <ArrowRight className="w-6 h-6 group-hover:translate-x-1 transition-transform" />
              </>
            )}
          </motion.button>
          
          <p className="text-center text-[10px] uppercase tracking-[0.3em] text-white/20">Privacy Guaranteed • Session Data Deleted on close</p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] text-white font-sans selection:bg-orange-500/30 overflow-hidden flex flex-col">
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-orange-600/10 blur-[120px] rounded-full animate-pulse" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-blue-600/10 blur-[120px] rounded-full" />
      </div>

      <header className="z-50 border-b border-white/5 bg-black/50 backdrop-blur-xl">
        <div className="max-w-[1600px] mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-gradient-to-br from-orange-500 to-orange-600 rounded-lg flex items-center justify-center shadow-lg shadow-orange-500/20">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <h1 className="text-lg font-semibold tracking-tight">Copilot <span className="text-white/40 font-normal">v3.0</span></h1>
          </div>

          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2 px-3 py-1 bg-white/5 border border-white/10 rounded-full text-[10px] font-bold tracking-widest text-white/60">
              <div className={`w-2 h-2 rounded-full ${isLive ? 'bg-green-500 animate-ping' : 'bg-white/20'}`} />
              {isLive ? 'LIVE' : 'STANDBY'}
            </div>
            <button 
              onClick={() => {
                setSetupDone(false);
                setResumeLoaded(false);
                setJdLoaded(false);
                setJdText("");
              }}
              className="text-[10px] font-bold tracking-widest text-white/40 hover:text-white transition-colors"
            >
              RESET ENGINE
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1600px] mx-auto w-full px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 overflow-hidden">
        
        {/* Left Column: Context & History */}
        <aside className="lg:col-span-3 flex flex-col gap-6 overflow-hidden">
          <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Active Anchors</h2>
                <Brain className="w-3 h-3 text-white/20" />
              </div>
              
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-3 p-3 rounded-xl bg-green-500/5 border border-green-500/20 text-green-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span className="text-xs font-medium uppercase tracking-wider">Resume Active</span>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-xl bg-green-500/5 border border-green-500/20 text-green-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span className="text-xs font-medium uppercase tracking-wider">JD Grounded</span>
                </div>
              </div>
            </div>

            <div className="space-y-4 pt-6 border-t border-white/5">
              <h2 className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Logic Mode</h2>
              <div className="grid grid-cols-2 gap-2">
                {['Concise', 'Balanced', 'STAR', 'Technical'].map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m.toLowerCase())}
                    className={`px-3 py-2 rounded-lg text-[10px] font-bold tracking-wider transition-all border ${mode === m.toLowerCase() ? 'bg-orange-500 border-orange-400 text-white' : 'bg-white/5 border-white/5 text-white/40 hover:bg-white/10'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button 
            onClick={toggleLive}
            disabled={isRequestingPermission}
            className={`mt-auto w-full py-5 rounded-2xl flex items-center justify-center gap-3 font-bold transition-all shadow-2xl relative overflow-hidden group ${isLive ? 'bg-red-500 text-white' : 'bg-orange-500 hover:bg-orange-600 text-white shadow-orange-500/10 border border-orange-400/20'} ${isRequestingPermission ? 'opacity-50 cursor-wait' : ''}`}
          >
             {(isLive || isRequestingPermission) && <div className="absolute inset-0 bg-white/20 animate-pulse pointer-events-none" />}
            {isRequestingPermission ? (
              <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin z-10" />
            ) : isLive ? (
              <MicOff className="w-6 h-6 z-10" />
            ) : (
              <Mic className="w-6 h-6 z-10" />
            )}
            <span className="z-10 text-lg">
              {isRequestingPermission ? 'AUTHORIZING...' : isLive ? 'STOP LISTENING' : 'GO LIVE'}
            </span>
          </button>
        </aside>

        {/* Middle Column: Live Transcript */}
        <section className="lg:col-span-4 flex flex-col gap-4 overflow-hidden">
          <div className="flex-1 rounded-2xl bg-black/40 border border-white/10 overflow-hidden flex flex-col shadow-inner">
            <div className="p-4 border-b border-white/5 flex items-center justify-between bg-white/2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-white/40" />
                <span className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Transcript Engine</span>
              </div>
              <div className="flex items-center gap-2">
                 <div className="w-1.5 h-1.5 rounded-full bg-green-500 mr-1" />
                 <span className="text-[10px] text-green-500/60 font-mono">PULSE_ESTABLISHED</span>
              </div>
            </div>
            
            <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 space-y-6 scroll-smooth">
              <AnimatePresence>
                {transcripts.length === 0 && (
                  <div className="h-full flex flex-col items-center justify-center text-center opacity-10">
                    <MessageSquare className="w-16 h-16 mb-4" />
                    <p className="text-sm font-medium">Awaiting voice activity...</p>
                  </div>
                )}
                {transcripts.map((item) => (
                  <motion.div
                    key={item.id}
                    initial={{ opacity: 0, x: item.isInterviewer ? -10 : 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    className={`flex flex-col ${item.isInterviewer ? 'items-start' : 'items-end'}`}
                    onClick={() => setSelectedItem(item)}
                  >
                    <div className={`group relative max-w-[95%] p-4 rounded-2xl text-sm leading-relaxed cursor-pointer transition-all ${item.isInterviewer ? 'bg-white/10 text-white border border-white/5 hover:border-white/20' : 'bg-orange-600/10 text-orange-100 border border-orange-500/20 hover:border-orange-500/40'}`}>
                      {item.isInterviewer && <div className="absolute -top-2 -left-2 w-6 h-6 bg-orange-500 rounded-lg flex items-center justify-center text-[10px] font-bold shadow-lg">?</div>}
                      {item.text}
                    </div>
                    <span className="text-[9px] mt-2 opacity-20 font-mono tracking-tighter">
                      {item.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* Right Column: AI Insights */}
        <section className="lg:col-span-5 h-full overflow-hidden">
          <AnimatePresence mode="wait">
            {selectedItem?.analysis ? (
              <motion.div
                key={selectedItem.id}
                initial={{ opacity: 0, scale: 0.98, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: -10 }}
                className="h-full rounded-2xl bg-white/5 border border-white/10 overflow-hidden flex flex-col shadow-2xl relative group"
              >
                <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-orange-500/50 to-transparent opacity-50" />
                
                <div className="p-8 border-b border-white/5 bg-gradient-to-b from-white/10 to-transparent relative">
                  <div className="flex items-center justify-between mb-8">
                    <div className="flex items-center gap-3">
                       <div className="p-3 bg-orange-500/20 rounded-xl border border-orange-500/20">
                        <Zap className="w-6 h-6 text-orange-500" />
                       </div>
                       <div>
                        <h3 className="text-[12px] font-bold uppercase tracking-[0.3em] text-orange-500">Neural Synthesis</h3>
                        <p className="text-[10px] text-white/30 font-bold uppercase tracking-widest">{selectedItem.analysis.suggestedTone} MODE</p>
                       </div>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="text-[10px] text-white/30 font-bold uppercase tracking-[0.2em]">MATCH_SCORE</span>
                      <span className="text-3xl font-mono font-bold text-orange-500 tabular-nums">{selectedItem.analysis.confidenceScore}%</span>
                    </div>
                  </div>
                  
                  <div className="relative">
                    <div className="absolute -left-5 top-0 bottom-0 w-1 bg-orange-500/40 rounded-full" />
                    <p className="text-2xl font-semibold leading-snug tracking-tight text-white/100">
                      {selectedItem.analysis.conciseBestAnswer}
                    </p>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-8 space-y-12">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                       <div className="p-1 rounded bg-white/5">
                        <Target className="w-3 h-3 text-white/40" />
                       </div>
                      <h4 className="text-[10px] font-bold uppercase tracking-[0.3em] text-white/40">Cognitive Expansion</h4>
                    </div>
                    <div className="p-6 rounded-3xl bg-white/[0.04] border border-white/5 text-[15px] leading-relaxed text-white/70 font-light selection:bg-orange-500/20">
                      {selectedItem.analysis.expandedAnswer}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-12">
                    <div className="space-y-6">
                      <div className="flex items-center gap-3">
                        <CheckCircle2 className="w-3 h-3 text-orange-500" />
                        <h4 className="text-[10px] font-bold uppercase tracking-[0.3em] text-white/40">Atomic Points</h4>
                      </div>
                      <div className="space-y-4">
                        {selectedItem.analysis.keyTalkingPoints.map((pt, i) => (
                          <div key={i} className="flex gap-4 text-xs leading-relaxed text-white/60 group/pt">
                            <span className="text-orange-500 font-mono text-[10px] mt-0.5 opacity-50 group-hover/pt:opacity-100 transition-opacity">0{i+1}</span>
                            <span className="font-medium">{pt}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-6">
                      <div className="flex items-center gap-3">
                        <AlertCircle className="w-3 h-3 text-blue-400" />
                        <h4 className="text-[10px] font-bold uppercase tracking-[0.3em] text-white/40">Predictive Logic</h4>
                      </div>
                      <div className="space-y-3">
                        {selectedItem.analysis.possibleFollowUpQuestions.map((q, i) => (
                          <div key={i} className="p-4 rounded-2xl bg-blue-500/[0.03] border border-blue-500/10 text-[11px] text-blue-300/60 hover:bg-blue-500/5 transition-all border-dashed">
                            {q}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center opacity-10 border border-dashed border-white/10 rounded-[2.5rem] p-12">
                <div className="w-24 h-24 border-2 border-white/10 rounded-full flex items-center justify-center mb-8 bg-white/[0.02]">
                   <Sparkles className="w-12 h-12" />
                </div>
                <h3 className="text-xl font-medium mb-3 tracking-tight">Neural Core Standby</h3>
                <p className="max-w-xs text-sm leading-relaxed">Select a question from the transcript to generate contextual intelligence based on your resume.</p>
              </div>
            )}
          </AnimatePresence>
        </section>
      </main>

      <footer className="p-4 pointer-events-none z-50 mt-auto">
        <div className="max-w-[1600px] mx-auto flex justify-between items-center text-[9px] text-white/10 uppercase tracking-[0.4em] font-black">
          <div className="flex items-center gap-6">
            <span className="flex items-center gap-2"><div className="w-1 h-1 rounded-full bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.8)]" /> ENGINE_READY</span>
            <span className="flex items-center gap-2"><div className="w-1 h-1 rounded-full bg-blue-500" /> MODEL: GEMINI_3.1</span>
          </div>
          <div className="flex items-center gap-8">
            <span>SYNC_LATENCY: <span className="text-green-500/40 font-mono">112MS</span></span>
            <span>SYSTEM_STABLE: <span className="text-green-500/40 font-mono text-xs">TRUE</span></span>
          </div>
        </div>
      </footer>
    </div>
  );
}
