import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { WebSocketServer } from "ws";
import { GoogleGenAI, Modality } from "@google/genai";
import multer from "multer";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const pdf = require("pdf-parse");
import dotenv from "dotenv";

dotenv.config();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY!,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

const upload = multer({ storage: multer.memoryStorage() });

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Memory store for session contexts
  const sessionContexts = new Map<string, { resumeText: string; jobDescription: string }>();

  // API Routes
  app.post("/api/upload-context", upload.fields([
    { name: 'resume', maxCount: 1 },
    { name: 'jobDescription', maxCount: 1 }
  ]), async (req: any, res) => {
    try {
      const sessionId = req.body.sessionId || 'default';
      const files = req.files as { [fieldname: string]: Express.Multer.File[] };
      let resumeText = "";
      let jobDescription = "";
      
      if (files['resume']) {
        const data = await pdf(files['resume'][0].buffer);
        resumeText = data.text;
      }
      
      if (files['jobDescription']) {
        const file = files['jobDescription'][0];
        if (file.mimetype === 'application/pdf') {
          const data = await pdf(file.buffer);
          jobDescription = data.text;
        } else {
          jobDescription = file.buffer.toString();
        }
      } else if (req.body.jobDescriptionText) {
        jobDescription = req.body.jobDescriptionText;
      }

      const existing = sessionContexts.get(sessionId) || { resumeText: "", jobDescription: "" };
      sessionContexts.set(sessionId, {
        resumeText: resumeText || existing.resumeText,
        jobDescription: jobDescription || existing.jobDescription
      });

      res.json({ success: true, message: "Context updated" });
    } catch (error) {
      console.error("Upload error:", error);
      res.status(500).json({ error: "Failed to process files" });
    }
  });

  app.post("/api/generate-response", async (req, res) => {
    const { question, history, mode = "balanced", sessionId = 'default' } = req.body;
    
    const context = sessionContexts.get(sessionId) || { resumeText: "No resume provided", jobDescription: "No job description provided" };
    
    const systemInstruction = `
      You are an elite AI Interview Copilot. Your goal is to help the candidate pass their interview.
      
      CONTEXT:
      - CANDIDATE RESUME: ${context.resumeText}
      - JOB DESCRIPTION: ${context.jobDescription}
      
      RESPONSE MODE: ${mode}
      
      INSTRUCTIONS:
      1. Analyze the interviewer's question in real-time.
      2. Provide a "Concise Best Answer" (30-45 seconds speaking time).
      3. Provide an "Expanded STAR Answer" if applicable.
      4. List "Key Talking Points".
      5. Suggest "Follow-up Questions" they might ask.
      6. Provide a "Confidence Score" (0-100).
      
      RULES:
      - Never invent fake experience.
      - Use specific keywords from the job description.
      - Sound natural, humanized, and confident.
      - Be concise. Avoid robotic fluff.
    `;

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview", 
        contents: [
          { role: 'user', parts: [{ text: `Question: ${question}\nHistory: ${JSON.stringify(history)}` }] }
        ],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
        }
      });

      res.json(JSON.parse(response.text || "{}"));
    } catch (error) {
      console.error("AI Error:", error);
      res.status(500).json({ error: "Failed to generate response" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: any, res: any) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });

  // WebSocket for Real-time Audio / Transcription (Gemini Live Bridge)
  const wss = new WebSocketServer({ server, path: '/api/live' });

  wss.on("connection", async (ws) => {
    console.log("Client connected to Live API bridge");
    
    let session: any = null;

    try {
      session = await ai.live.connect({
        model: "gemini-3.1-flash-live-preview", 
        callbacks: {
          onmessage: (message) => {
            // Forward relevant content chunks to client
            if (message.serverContent?.modelTurn?.parts?.[0]?.text) {
              ws.send(JSON.stringify({ transcription: message.serverContent.modelTurn.parts[0].text }));
            }
          },
        },
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: "You are an interviewer's ear. Transcribe only what the interviewer says clearly. Do not respond yourself.",
        }
      });
    } catch (error) {
      console.error("Live API connection error:", error);
    }

    ws.on("message", (data) => {
      if (session) {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.audio) {
            session.sendRealtimeInput({
              audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" }
            });
          }
        } catch (e) {}
      }
    });

    ws.on("close", () => {
      if (session) session.close();
    });
  });
}

startServer();

