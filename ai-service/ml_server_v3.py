import asyncio
import time
from pathlib import Path

import cv2
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from landmark_extractor import FrameExtractor
from predictor_v3 import Predictor
from segmenter import SignSegmenter, load_idle_stats

BASE_DIR = Path(__file__).resolve().parent
CHECKPOINT = BASE_DIR / "signova_v3.pth"
HAND_MODEL = BASE_DIR / "models" / "hand_landmarker.task"
POSE_MODEL = BASE_DIR / "models" / "pose_landmarker_lite.task"
MIN_CONFIDENCE = 0.35        # below this, stay quiet instead of guessing
SLOW_SECONDS = 0.15          # warn if one frame takes longer than this

app = FastAPI(title="SIGNOVA AI Service")

predictor = Predictor(CHECKPOINT)
PRE_RATIO, POST_RATIO = load_idle_stats(BASE_DIR / "idle_stats.json")
print("SIGNOVA v3 model loaded. Classes:", len(predictor.classes))

rooms = {}


@app.websocket("/ws/{call_id}/{participant_id}")
async def recognition_socket(websocket: WebSocket, call_id: str, participant_id: str):
    await websocket.accept()

    participants = rooms.setdefault(call_id, {})
    if participant_id in participants:
        await websocket.close(code=1008)
        return
    participants[participant_id] = websocket
    print(f"{participant_id} connected to call {call_id}")

    extractor = FrameExtractor(HAND_MODEL, POSE_MODEL, tracking=True, pose_every=5,
                              hand_confidence=0.3, hold_s=0.15)
    segmenter = SignSegmenter(pre_ratio=PRE_RATIO, post_ratio=POST_RATIO)
    frames_seen = 0

    try:
        await websocket.send_json({"type": "connected", "message": "SIGNOVA recognition ready"})

        while True:
            image_bytes = await websocket.receive_bytes()
            frame = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                continue

            t = time.monotonic()
            features = await asyncio.to_thread(extractor.extract, frame, t)
            took = time.monotonic() - t
            frames_seen += 1
            if took > SLOW_SECONDS and frames_seen % 30 == 0:
                print(f"Slow: {took * 1000:.0f} ms per frame - lower the frame rate sent by the website")

            segment = segmenter.push(t, features)
            if segment is None:
                continue

            top = await asyncio.to_thread(predictor.predict, segment)
            gloss, confidence = top[0]
            print("Sign finished ->", top)
            if confidence < MIN_CONFIDENCE:
                # a sign was seen but the model is not sure: tell the frontend (new message type,
                # so older clients that only know "sign_prediction" simply ignore it)
                await websocket.send_json({
                    "type": "sign_uncertain",
                    "gloss": gloss,
                    "confidence": round(confidence, 4),
                })
                continue

            await websocket.send_json({
                "type": "sign_prediction",
                "gloss": gloss,
                "confidence": round(confidence, 4),
                "alternatives": [{"gloss": g, "confidence": round(c, 4)} for g, c in top[1:]],
            })

    except WebSocketDisconnect:
        print(f"{participant_id} disconnected")
    except Exception as error:
        print("Recognition error:", error)
    finally:
        extractor.close()
        participants.pop(participant_id, None)
        if not participants:
            rooms.pop(call_id, None)
